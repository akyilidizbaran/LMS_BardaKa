const pino = require('pino');
const pinoHttp = require('pino-http');
const { v4: uuidv4 } = require('uuid');

const logger = pino({
    level: process.env.LOG_LEVEL || 'info',
    transport: {
        target: 'pino-pretty', // Nice for dev, ignored in prod usually if not installed or configured differently
        options: { colorize: true }
    },
    serializers: {
        req: (req) => ({
            id: req.id,
            method: req.method,
            url: req.url,
            // Don't log headers/body sensitive info
            query: req.query,
            params: req.params,
        }),
        res: (res) => ({
            statusCode: res.statusCode
        })
    }
});

const httpLogger = pinoHttp({
    logger,
    genReqId: function (req) { return req.headers['x-request-id'] || uuidv4() },
    customLogLevel: function (req, res, err) {
        if (res.statusCode >= 500 || err) return 'error'
        if (res.statusCode >= 400) return 'warn'
        return 'info'
    },
    // Don't log health checks to reduce noise
    autoLogging: {
        ignore: (req) => req.url === '/health'
    }
});

module.exports = { logger, httpLogger };
