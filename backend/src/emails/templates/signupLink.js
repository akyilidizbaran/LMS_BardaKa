const { escapeHtml, wrapHtml } = require('./templateUtils');

module.exports = ({ link }) => {
    const safeLink = escapeHtml(link);
    const subject = 'Complete your registration';
    const text = [
        'Use the link below to finish creating your account:',
        '',
        link,
        '',
        'This link expires soon. If you did not request it, you can ignore this email.'
    ].join('\n');

    const html = wrapHtml(subject, `
      <p>Use the link below to finish creating your account:</p>
      <p><a href="${safeLink}">Complete registration</a></p>
      <p>This link expires soon. If you did not request it, you can ignore this email.</p>
    `);

    return { subject, text, html };
};
