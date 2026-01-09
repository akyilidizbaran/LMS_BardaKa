const crypto = require('crypto');

let argon2 = null;
let bcrypt = null;

const loadArgon2 = () => {
    if (argon2) return argon2;
    try {
        argon2 = require('argon2');
    } catch (err) {
        argon2 = null;
    }
    return argon2;
};

const loadBcrypt = () => {
    if (bcrypt) return bcrypt;
    try {
        bcrypt = require('bcryptjs');
    } catch (err) {
        bcrypt = null;
    }
    return bcrypt;
};

const DEFAULT_ALGO = 'argon2';

const getAlgo = () => {
    const algo = (process.env.PASSWORD_HASH_ALGO || DEFAULT_ALGO).toLowerCase();
    return ['argon2', 'bcrypt'].includes(algo) ? algo : DEFAULT_ALGO;
};

const isArgonHash = (hash) => hash && hash.startsWith('$argon2');
const isBcryptHash = (hash) => hash && hash.startsWith('$2');
const isScryptHash = (hash) => hash && hash.startsWith('scrypt$');

const scryptHash = (password) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
};

const scryptVerify = (password, hash) => {
    const parts = String(hash).split('$');
    if (parts.length !== 3) return false;
    const salt = parts[1];
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(parts[2], 'hex'), Buffer.from(derived, 'hex'));
};

const hashPassword = async (password) => {
    const algo = getAlgo();
    if (algo === 'bcrypt') {
        const bcryptLib = loadBcrypt();
        if (bcryptLib) {
            const rounds = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
            return bcryptLib.hash(password, rounds);
        }
        console.warn('bcryptjs not installed; falling back to scrypt hashing.');
        return scryptHash(password);
    }
    const argonLib = loadArgon2();
    if (argonLib) {
        return argonLib.hash(password, { type: argonLib.argon2id });
    }
    const bcryptLib = loadBcrypt();
    if (bcryptLib) {
        const rounds = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
        return bcryptLib.hash(password, rounds);
    }
    console.warn('argon2/bcryptjs not installed; falling back to scrypt hashing.');
    return scryptHash(password);
};

const verifyPassword = async (password, hash) => {
    if (!hash) return false;
    if (isArgonHash(hash)) {
        const argonLib = loadArgon2();
        if (!argonLib) return false;
        return argonLib.verify(hash, password);
    }
    if (isBcryptHash(hash)) {
        const bcryptLib = loadBcrypt();
        if (!bcryptLib) return false;
        return bcryptLib.compare(password, hash);
    }
    if (isScryptHash(hash)) {
        return scryptVerify(password, hash);
    }
    return false;
};

const shouldRehash = () => process.env.PASSWORD_HASH_REHASH_ON_LOGIN === 'true';

const maybeRehash = async (password, hash) => {
    if (!shouldRehash()) return null;
    const algo = getAlgo();
    if (algo === 'argon2' && isBcryptHash(hash)) {
        return hashPassword(password);
    }
    if (algo === 'bcrypt' && isArgonHash(hash)) {
        return hashPassword(password);
    }
    return null;
};

module.exports = {
    hashPassword,
    verifyPassword,
    maybeRehash,
    getAlgo
};
