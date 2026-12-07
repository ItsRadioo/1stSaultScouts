import { firebaseConfig, apiUrl } from './config.js';

let auth;
let sdk;
export async function connect(onUser) {
  const loginMessage = document.querySelector('#login-message');
  if (!firebaseConfig || !apiUrl) {
    loginMessage.textContent = 'Google sign-in is being set up for the Scout group.';
    return;
  }
  try {
    const [app, authSdk] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js')
    ]);
    sdk = authSdk;
    auth = sdk.getAuth(app.initializeApp(firebaseConfig));
    const button = document.createElement('button');
    button.className = 'button button-gold';
    button.textContent = 'Continue with Google';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider()); }
      catch { loginMessage.textContent = 'Google sign-in could not complete. Try again.'; }
      finally { button.disabled = false; }
    });
    document.querySelector('#login').append(button);
    loginMessage.textContent = '';
    let opened = false;
    sdk.onAuthStateChanged(auth, async user => {
      if (!user) {
        if (opened) location.reload();
        return;
      }
      try { await onUser(); opened = true; }
      catch (error) { loginMessage.textContent = error.message; }
    });
  } catch {
    loginMessage.textContent = 'Scout Base could not connect to Google sign-in. Try reloading.';
  }
}
export async function request(path, options = {}) {
  const token = await auth.currentUser.getIdToken();
  return fetch(apiUrl + path, {...options, headers:{...options.headers, Authorization:'Bearer ' + token}});
}
export async function signOut() { await sdk.signOut(auth); }
