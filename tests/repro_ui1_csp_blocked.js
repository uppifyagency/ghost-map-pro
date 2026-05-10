// External script per repro_ui1_csp_blocked.html
// Necessario perché CSP `script-src 'self'` blocca inline <script>.
// Questo file dimostra il FIX pattern: addEventListener invece di onclick=.

document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('fixBtn');
    if (btn) {
        btn.addEventListener('click', () => {
            alert('addEventListener fired — questo è il pattern di fix');
        });
    }
});
