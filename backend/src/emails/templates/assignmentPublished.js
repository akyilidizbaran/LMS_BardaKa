const { escapeHtml, wrapHtml } = require('./templateUtils');

module.exports = ({ assignmentTitle, courseTitle, link }) => {
    const safeAssignmentTitle = escapeHtml(assignmentTitle);
    const safeCourseTitle = escapeHtml(courseTitle);
    const safeLink = escapeHtml(link);

    const subject = `New assignment posted: ${assignmentTitle}`;
    const text = [
        `A new assignment "${assignmentTitle}" has been posted in ${courseTitle}.`,
        '',
        `View assignment: ${link}`,
        '',
        'If you did not expect this email, you can ignore it.'
    ].join('\n');

    const html = wrapHtml(subject, `
      <p>A new assignment "<strong>${safeAssignmentTitle}</strong>" has been posted in <strong>${safeCourseTitle}</strong>.</p>
      <p><a href="${safeLink}">View assignment</a></p>
      <p>If you did not expect this email, you can ignore it.</p>
    `);

    return { subject, text, html };
};
