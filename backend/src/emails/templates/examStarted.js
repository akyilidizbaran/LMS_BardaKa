const { escapeHtml, wrapHtml } = require('./templateUtils');

module.exports = ({ examTitle, courseTitle, link }) => {
    const safeExamTitle = escapeHtml(examTitle);
    const safeCourseTitle = escapeHtml(courseTitle);
    const safeLink = escapeHtml(link);

    const subject = `Your exam has started: ${examTitle}`;
    const text = [
        `Your exam "${examTitle}" in ${courseTitle} has started.`,
        '',
        `Continue exam: ${link}`,
        '',
        'If you did not expect this email, you can ignore it.'
    ].join('\n');

    const html = wrapHtml(subject, `
      <p>Your exam "<strong>${safeExamTitle}</strong>" in <strong>${safeCourseTitle}</strong> has started.</p>
      <p><a href="${safeLink}">Continue exam</a></p>
      <p>If you did not expect this email, you can ignore it.</p>
    `);

    return { subject, text, html };
};
