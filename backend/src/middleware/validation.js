const { z } = require('zod');

const validate = (schema) => (req, res, next) => {
    try {
        schema.parse(req.body);
        next();
    } catch (err) {
        if (err instanceof z.ZodError || err.name === 'ZodError' || (err.errors && Array.isArray(err.errors))) {
            const errors = err.errors || [];
            return res.status(400).json({
                error: 'Validation Error',
                details: errors.map(e => `${e.path.join('.')}: ${e.message}`)
            });
        }
        console.error('Validation unexpected error:', err);
        next(err);
    }
};

const Schemas = {
    enroll: z.object({
        email: z.string().email().trim().toLowerCase(),
        roleInCourse: z.enum(['student', 'instructor', 'Student', 'Instructor'])
    }),
    createCourse: z.object({
        code: z.string().min(3).max(20).trim(),
        title: z.string().min(3).max(100).trim()
    }),
    createAssignment: z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        dueAt: z.string().datetime().optional()
    })
};

module.exports = { validate, Schemas };
