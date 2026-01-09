#!/usr/bin/env node
/**
 * Seed test users with password: 123456789
 */
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

// Load env like server.js does
require('dotenv').config({ path: [__dirname + '/../.env', __dirname + '/../../secrets/app.env'] });
const db = require('../src/db');

const PASSWORD = '123456789';

const USERS = [
    { email: 'student@example.com', name: 'Test Student', role: 'student' },
    { email: 'instructor@example.com', name: 'Test Instructor', role: 'instructor' },
    { email: 'admin@example.com', name: 'Test Admin', role: 'admin' }
];

async function seed() {
    console.log('Seeding test users...');

    const hash = await bcrypt.hash(PASSWORD, 10);
    console.log('Password hash generated');

    for (const u of USERS) {
        try {
            const result = await db.query(
                `INSERT INTO users (id, email, name, password_hash, role, provider, created_at)
                 VALUES ($1, $2, $3, $4, $5, 'local', NOW())
                 ON CONFLICT (email) DO UPDATE SET 
                    password_hash = EXCLUDED.password_hash,
                    role = EXCLUDED.role,
                    name = EXCLUDED.name
                 RETURNING id, email, role`,
                [uuidv4(), u.email, u.name, hash, u.role]
            );
            console.log(`✓ ${result.rows[0].email} (${result.rows[0].role})`);
        } catch (err) {
            console.error(`✗ ${u.email}:`, err.message);
        }
    }

    console.log('\nTest users created! Password: 123456789');
    process.exit(0);
}

seed();
