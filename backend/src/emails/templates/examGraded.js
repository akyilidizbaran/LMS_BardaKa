const { escapeHtml, wrapHtml } = require('./templateUtils');

module.exports = ({ examTitle, courseTitle, link }) => {
    const safeExamTitle = escapeHtml(examTitle);
    const safeCourseTitle = escapeHtml(courseTitle);
    const safeLink = escapeHtml(link);

    const subject = `Exam graded: ${examTitle}`;
    const text = [
        `Your exam "${examTitle}" in ${courseTitle} has been graded.`,
        '',
        `View results: ${link}`,
        '',
        'If you did not expect this email, you can ignore it.'
    ].join('\n');

    const html = wrapHtml(subject, `
      <p>Your exam "<strong>${safeExamTitle}</strong>" in <strong>${safeCourseTitle}</strong> has been graded.</p>
      <p><a href="${safeLink}">View results</a></p>
      <p>If you did not expect this email, you can ignore it.</p>
    `);

    return { subject, text, html };
};
