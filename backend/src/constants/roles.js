/**
 * Role Constants and Permissions
 * Centralizes all role-based access control logic
 */

// Valid roles in the system
const ROLES = {
    ADMIN: 'admin',
    INSTRUCTOR: 'instructor',
    STUDENT: 'student',
    ASSISTANT: 'assistant',
    GUEST: 'guest'
};

const ALL_ROLES = Object.values(ROLES);

// Role hierarchy (higher index = more permissions)
const ROLE_HIERARCHY = {
    [ROLES.GUEST]: 0,
    [ROLES.STUDENT]: 1,
    [ROLES.ASSISTANT]: 2,
    [ROLES.INSTRUCTOR]: 3,
    [ROLES.ADMIN]: 4
};

// Permission definitions
const PERMISSIONS = {
    // Course permissions
    COURSE_VIEW: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT, ROLES.STUDENT],
    COURSE_CREATE: [ROLES.ADMIN, ROLES.INSTRUCTOR],
    COURSE_EDIT: [ROLES.ADMIN, ROLES.INSTRUCTOR],
    COURSE_DELETE: [ROLES.ADMIN],
    COURSE_ENROLL: [ROLES.ADMIN, ROLES.INSTRUCTOR],

    // Material permissions
    MATERIAL_VIEW: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT, ROLES.STUDENT],
    MATERIAL_CREATE: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],
    MATERIAL_EDIT: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],
    MATERIAL_DELETE: [ROLES.ADMIN, ROLES.INSTRUCTOR],

    // Exam permissions
    EXAM_VIEW: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT, ROLES.STUDENT],
    EXAM_CREATE: [ROLES.ADMIN, ROLES.INSTRUCTOR],
    EXAM_EDIT: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],
    EXAM_PUBLISH: [ROLES.ADMIN, ROLES.INSTRUCTOR],
    EXAM_DELETE: [ROLES.ADMIN, ROLES.INSTRUCTOR],
    EXAM_TAKE: [ROLES.STUDENT],
    EXAM_GRADE: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],

    // Question Bank permissions
    QBANK_VIEW: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],
    QBANK_CREATE: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],
    QBANK_EDIT: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],
    QBANK_DELETE: [ROLES.ADMIN, ROLES.INSTRUCTOR],

    // User permissions
    USER_VIEW_ALL: [ROLES.ADMIN],
    USER_CREATE: [ROLES.ADMIN],
    USER_EDIT: [ROLES.ADMIN],
    USER_DELETE: [ROLES.ADMIN],
    USER_CHANGE_ROLE: [ROLES.ADMIN],

    // Admin permissions
    ADMIN_PANEL: [ROLES.ADMIN],
    ADMIN_REPORTS: [ROLES.ADMIN],
    ADMIN_AUDIT_LOGS: [ROLES.ADMIN],

    // Instructor panel (limited for assistant)
    INSTRUCTOR_PANEL: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],

    // Public/Guest permissions
    PUBLIC_BROWSE: [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.STUDENT, ROLES.ASSISTANT, ROLES.GUEST],
    DASHBOARD_VIEW: ALL_ROLES
};

/**
 * Check if a role has a specific permission
 */
const hasPermission = (role, permission) => {
    const allowedRoles = PERMISSIONS[permission];
    if (!allowedRoles) return false;
    return allowedRoles.includes(role);
};

/**
 * Check if role is at least as high as required role
 */
const isRoleAtLeast = (userRole, requiredRole) => {
    const userLevel = ROLE_HIERARCHY[userRole] ?? -1;
    const requiredLevel = ROLE_HIERARCHY[requiredRole] ?? 999;
    return userLevel >= requiredLevel;
};

/**
 * Validate if a role string is valid
 */
const isValidRole = (role) => ALL_ROLES.includes(role);

/**
 * Get permissions for a role
 */
const getPermissionsForRole = (role) => {
    const perms = [];
    for (const [perm, roles] of Object.entries(PERMISSIONS)) {
        if (roles.includes(role)) {
            perms.push(perm);
        }
    }
    return perms;
};

/**
 * Role-specific route restrictions
 */
const ROLE_ROUTE_ACCESS = {
    // Routes that require specific roles
    '/api/admin/*': [ROLES.ADMIN],
    '/api/users': [ROLES.ADMIN],
    '/api/audit-logs': [ROLES.ADMIN],
    '/api/qbank/*': [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT],
    '/api/grades/*': [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT, ROLES.STUDENT],
    '/api/courses/*': [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT, ROLES.STUDENT],
    '/api/materials/*': [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT, ROLES.STUDENT],
    '/api/exams/*': [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT, ROLES.STUDENT],
    '/api/mobile/*': [ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.STUDENT, ROLES.ASSISTANT],
};

module.exports = {
    ROLES,
    ALL_ROLES,
    ROLE_HIERARCHY,
    PERMISSIONS,
    hasPermission,
    isRoleAtLeast,
    isValidRole,
    getPermissionsForRole,
    ROLE_ROUTE_ACCESS
};
