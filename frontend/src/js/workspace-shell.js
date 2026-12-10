import { getToken, removeToken } from './api.js';

function updateSidebar() {
    const authenticated = Boolean(getToken());
    document.querySelectorAll('[data-ws-sign-out]').forEach(button => {
        button.classList.toggle('ws-visible', authenticated);
        button.hidden = !authenticated;
    });
    document.querySelectorAll('[data-ws-account]').forEach(link => {
        link.textContent = authenticated ? 'My routes' : 'Sign in';
        link.href = authenticated ? 'saved-routes.html' : 'login.html';
    });
}

document.querySelectorAll('[data-ws-sign-out]').forEach(button => button.addEventListener('click', () => {
    removeToken();
    sessionStorage.removeItem('demai_account_email');
    location.assign('/app/login.html?reason=logout');
}));
updateSidebar();
window.addEventListener('pageshow', updateSidebar);
window.addEventListener('demai:unauthorized', updateSidebar);
