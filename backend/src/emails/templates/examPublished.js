const { escapeHtml, wrapHtml } = require('./templateUtils');

module.exports = ({ examTitle, courseTitle, link }) => {
    const safeExamTitle = escapeHtml(examTitle);
    const safeCourseTitle = escapeHtml(courseTitle);
    const safeLink = escapeHtml(link);

    const subject = `New exam published: ${examTitle}`;
    const text = [
        `A new exam "${examTitle}" is now available in ${courseTitle}.`,
        '',
        `View exam: ${link}`,
        '',
        'If you did not expect this email, you can ignore it.'
    ].join('\n');

    const html = wrapHtml(subject, `
      <p>A new exam "<strong>${safeExamTitle}</strong>" is now available in <strong>${safeCourseTitle}</strong>.</p>
      <p><a href="${safeLink}">View exam</a></p>
      <p>If you did not expect this email, you can ignore it.</p>
    `);

    return { subject, text, html };
};
