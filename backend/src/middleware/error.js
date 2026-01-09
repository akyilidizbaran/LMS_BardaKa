// Simple error handler
const errorHandler = (err, req, res, next) => {
    // Log the error
    console.error(err.stack || err);

    // Default to 500
    let status = err.status || 500;
    let message = err.message || 'Server Error';

    // If headers already sent, delegate to default handler
    if (res.headersSent) {
        return next(err);
    }

    res.status(status).json({
        error: message,
        code: err.code // Optional PG error code
    });
};

module.exports = errorHandler;
