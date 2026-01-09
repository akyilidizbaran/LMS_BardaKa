/**
 * Email Verification Template
 */

const APP_NAME = 'LMS';

const emailVerification = ({ verifyUrl, userName }) => {
    const html = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>E-posta Doğrulama</title>
</head>
<body style="margin: 0; padding: 0; background-color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #0f172a; padding: 40px 20px;">
        <tr>
            <td align="center">
                <table width="100%" max-width="480" cellpadding="0" cellspacing="0" style="background-color: #1e293b; border-radius: 16px; overflow: hidden; max-width: 480px;">
                    <!-- Header -->
                    <tr>
                        <td style="padding: 32px 32px 24px; text-align: center;">
                            <div style="width: 56px; height: 56px; background: linear-gradient(135deg, #6366f1, #4f46e5); border-radius: 14px; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
                                <span style="color: white; font-size: 24px; font-weight: bold;">L</span>
                            </div>
                            <h1 style="color: #f8fafc; font-size: 24px; font-weight: 600; margin: 0;">E-posta Doğrulama</h1>
                        </td>
                    </tr>
                    
                    <!-- Content -->
                    <tr>
                        <td style="padding: 0 32px 32px;">
                            <p style="color: #94a3b8; font-size: 16px; line-height: 1.6; margin: 0 0 24px;">
                                Merhaba${userName ? ` <strong style="color: #f8fafc;">${userName}</strong>` : ''},
                            </p>
                            <p style="color: #94a3b8; font-size: 16px; line-height: 1.6; margin: 0 0 24px;">
                                ${APP_NAME} hesabınızı aktifleştirmek için aşağıdaki butona tıklayın:
                            </p>
                            
                            <!-- Button -->
                            <table width="100%" cellpadding="0" cellspacing="0">
                                <tr>
                                    <td align="center" style="padding: 8px 0 24px;">
                                        <a href="${verifyUrl}" style="display: inline-block; background: linear-gradient(135deg, #6366f1, #4f46e5); color: white; text-decoration: none; padding: 14px 32px; border-radius: 10px; font-weight: 600; font-size: 16px;">
                                            E-postamı Doğrula
                                        </a>
                                    </td>
                                </tr>
                            </table>
                            
                            <p style="color: #64748b; font-size: 14px; line-height: 1.6; margin: 0 0 16px;">
                                Bu link 24 saat geçerlidir. Eğer bu hesabı siz oluşturmadıysanız, bu e-postayı görmezden gelebilirsiniz.
                            </p>
                            
                            <!-- Link fallback -->
                            <p style="color: #64748b; font-size: 12px; line-height: 1.6; margin: 0; word-break: break-all;">
                                Buton çalışmıyorsa: <a href="${verifyUrl}" style="color: #6366f1;">${verifyUrl}</a>
                            </p>
                        </td>
                    </tr>
                    
                    <!-- Footer -->
                    <tr>
                        <td style="padding: 24px 32px; border-top: 1px solid #334155; text-align: center;">
                            <p style="color: #64748b; font-size: 12px; margin: 0;">
                                © ${new Date().getFullYear()} ${APP_NAME}. Tüm hakları saklıdır.
                            </p>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>
    `.trim();

    const text = `
${APP_NAME} - E-posta Doğrulama

Merhaba${userName ? ` ${userName}` : ''},

Hesabınızı aktifleştirmek için aşağıdaki linke tıklayın:
${verifyUrl}

Bu link 24 saat geçerlidir.

Eğer bu hesabı siz oluşturmadıysanız, bu e-postayı görmezden gelebilirsiniz.
    `.trim();

    return { html, text };
};

module.exports = emailVerification;
