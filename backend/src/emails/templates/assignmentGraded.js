const { escapeHtml, wrapHtml } = require('./templateUtils');

module.exports = ({ assignmentTitle, courseTitle, link }) => {
    const safeAssignmentTitle = escapeHtml(assignmentTitle);
    const safeCourseTitle = escapeHtml(courseTitle);
    const safeLink = escapeHtml(link);

    const subject = `Assignment graded: ${assignmentTitle}`;
    const text = [
        `Your assignment "${assignmentTitle}" in ${courseTitle} has been graded.`,
        '',
        `View details: ${link}`,
        '',
        'If you did not expect this email, you can ignore it.'
    ].join('\n');

    const html = wrapHtml(subject, `
      <p>Your assignment "<strong>${safeAssignmentTitle}</strong>" in <strong>${safeCourseTitle}</strong> has been graded.</p>
      <p><a href="${safeLink}">View details</a></p>
      <p>If you did not expect this email, you can ignore it.</p>
    `);

    return { subject, text, html };
};
