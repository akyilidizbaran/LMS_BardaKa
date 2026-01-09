const requireSEB = (req, res, next) => {
    const ua = (req.headers['user-agent'] || '').toLowerCase();

    // Check for SafeExamBrowser or SEB
    if (ua.includes('safeexambrowser') || ua.includes('seb')) {
        return next();
    }

    return res.status(403).json({
        error: 'Exam requires Safe Exam Browser',
        code: 'SEB_REQUIRED',
        downloadConfig: '/api/exam/config'
    });
};

module.exports = { requireSEB };
