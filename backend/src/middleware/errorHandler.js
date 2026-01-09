const { logger } = require('./logger');

const errorHandler = (err, req, res, next) => {
    const statusCode = err.statusCode || 500;
    const message = err.message || 'Internal Server Error';
    const requestId = req.id || 'unknown';

    // Log the error (fallback to app logger if request logger isn't present)
    const log = (req && req.log && typeof req.log.error === 'function') ? req.log : logger;
    if (log && typeof log.error === 'function') {
        log.error({
            err,
            requestId,
            url: req.originalUrl,
            method: req.method
        }, 'Unhandled Error');
    }

    // Response
    res.status(statusCode).json({
        error: {
            message: process.env.NODE_ENV === 'production' && statusCode === 500 ? 'Internal Server Error' : message,
            code: err.code || 'INTERNAL_ERROR',
            name: err.name,
            stack: process.env.NODE_ENV !== 'production' ? err.stack : undefined,
            requestId
        }
    });
};

module.exports = errorHandler;
