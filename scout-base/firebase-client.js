import { firebaseConfig, setupComplete } from './config.js';
import { apply, blank, sections, today } from './inventory.js';
import { qrSvg } from './qr.js';

let auth, sdk, store, db;
const address = () => auth.currentUser.email.toLowerCase();
const person = () => (auth.currentUser.displayName || address()).slice(0,150);
const record = () => store.doc(db,'private','inventory');
const response = (data,status=200) => Response.json(data,{status});
function snapshotState(snapshot) {
  const row=snapshot.data();
  return row ? {state:JSON.parse(row.data),revision:row.revision} : {state:blank(),revision:0};
}
async function member() {
  const entry=await store.getDoc(store.doc(db,'members',address()));
  if (!entry.exists()) throw new Error('Ask a Scout Base administrator to invite this email address.');
  return {name:person(),admin:entry.data().role==='admin'};
}
function bindPasswordForms(message) {
  const setup = document.querySelector('#setup-password');
  const login = document.querySelector('#password-login');
  const signInLink = location.href;
  const isSetup = sdk.isSignInWithEmailLink(auth, signInLink);
  const run = (button, action) => async event => {
    event.preventDefault();
    button.disabled = true;
    message.textContent = '';
    try { await action(); }
    catch (error) { message.textContent = error.message; }
    finally { button.disabled = false; }
  };
  if (isSetup) {
    document.querySelector('#login').hidden = true;
    setup.hidden = false;
    let verifiedAccount;
    setup.addEventListener('submit', run(setup.querySelector('button'), async () => {
      const { email, password, confirm } = setup.elements;
      if (password.value !== confirm.value) throw new Error('Enter the same password in both fields.');
      const enteredEmail = email.value.trim().toLowerCase();
      if (!verifiedAccount) {
        const credential = await sdk.signInWithEmailLink(auth, enteredEmail, signInLink);
        verifiedAccount = credential.user;
        email.readOnly = true;
      }
      if (!auth.currentUser || auth.currentUser.uid !== verifiedAccount.uid) throw new Error('Open a fresh setup email to continue.');
      await member();
      await sdk.updatePassword(verifiedAccount, password.value);
      location.replace(new URL('./', location.href));
    }));
    message.textContent = 'Use the address that received this invitation and choose a password of at least 12 characters.';
    return true;
  }
  login.hidden = false;
  login.addEventListener('submit', run(login.querySelector('[type=submit]'), async () => {
    try { await sdk.signInWithEmailAndPassword(auth, login.elements.email.value.trim(), login.elements.password.value); }
    catch { throw new Error('Sign-in failed. Check your email and password, or reset your password.'); }
  }));
  const reset = document.querySelector('#reset-password');
  reset.addEventListener('click', run(reset, async () => {
    const email = login.elements.email;
    if (!email.value || !email.reportValidity()) throw new Error('Enter your email address first.');
    try { await sdk.sendPasswordResetEmail(auth, email.value.trim(), { url:new URL('./', location.href).href }); }
    catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
    message.textContent = 'If the address has a Scout Base account, a reset email is on its way.';
  }));
  return false;
}

export async function connect(onUser) {
  const message=document.querySelector('#login-message');
  if (!setupComplete) {
    message.textContent='Google sign-in is being set up for the Scout group.';
    return;
  }
  try {
    const base='https://www.gstatic.com/firebasejs/12.6.0/';
    const [app, authSdk, firestore]=await Promise.all([
      import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-firestore.js')
    ]);
    sdk=authSdk;
    store=firestore;
    const instance=app.initializeApp(firebaseConfig);
    auth=sdk.getAuth(instance);
    db=store.getFirestore(instance);
    message.textContent='';
    if (bindPasswordForms(message)) return;
    const button=document.createElement('button');
    button.className='button button-gold';
    button.textContent='Continue with Google';
    button.addEventListener('click',async()=>{
      button.disabled=true;
      try {
        const provider=new sdk.GoogleAuthProvider();
        provider.setCustomParameters({prompt:'select_account'});
        await sdk.signInWithPopup(auth,provider);
      } catch {
        message.textContent='Google sign-in could not complete. Try again.';
      } finally { button.disabled=false; }
    });
    document.querySelector('#login').append(button);
    message.textContent='';
    let opened=false;
    sdk.onAuthStateChanged(auth,async account=>{
      if (!account) { if (opened) location.reload(); return; }
      try { await onUser(); opened=true; }
      catch (error) { message.textContent=error.message; }
    });
  } catch { message.textContent='Scout Base could not connect to Google sign-in. Try reloading.'; }
}

async function update(command,user,queuedId) {
  return store.runTransaction(db,async transaction=>{
    const queued=queuedId ? store.doc(db,'requests',queuedId) : null;
    const pending=queued && await transaction.get(queued);
    const {state,revision}=snapshotState(await transaction.get(record()));
    if (queued && !pending.exists()) throw new Error('This request has already been reviewed.');
    if (!queued && revision!==command.revision) return response({error:'Someone updated the inventory. Review the latest records and try again.'},409);
    const actor=pending ? {name:pending.data().name,admin:false} : user;
    if (pending) command={kind:pending.data().kind,data:JSON.parse(pending.data().payload)};
    apply(state,command.kind,command.data || {},actor,today());
    const data=JSON.stringify(state);
    if (data.length>=230000) throw new Error('The inventory is full. Export a backup and contact the administrator.');
    transaction.set(record(),{data,revision:revision+1});
    if (queued) transaction.delete(queued);
    return response({state,revision:revision+1,user,day:today(),sections});
  });
}

export async function request(path,options={}) {
  try {
    const user=await member();
    const url=new URL(path,location.origin);
    if (url.pathname==='/api/state') return response({...snapshotState(await store.getDoc(record())),user,day:today(),sections});
    if (url.pathname==='/api/label') {
      const {state}=snapshotState(await store.getDoc(record()));
      const gear=state.items.find(item=>item.id===url.searchParams.get('id'));
      if (!gear) return response({error:'Equipment item was not found.'},404);
      const link=new URL('./',location.href);
      link.searchParams.set('gear',gear.code);
      return new Response(qrSvg(link.href),{headers:{'content-type':'image/svg+xml'}});
    }
    const command=JSON.parse(options.body);
    if (user.admin) return await update(command,user);
    const {state}=snapshotState(await store.getDoc(record()));
    apply(state,command.kind,command.data || {},user,today());
    await store.addDoc(store.collection(db,'requests'),{
      uid:auth.currentUser.uid,email:address(),name:person(),kind:command.kind,
      payload:JSON.stringify(command.data || {}),created:store.serverTimestamp()
    });
    return response({queued:true},202);
  } catch (error) {
    return response({error:error.message},400);
  }
}

export async function reviewRequests() {
  const user=await member();
  const requests=store.collection(db,'requests');
  const query=user.admin ? requests : store.query(requests,store.where('uid','==',auth.currentUser.uid));
  return (await store.getDocs(query)).docs.map(entry=>({id:entry.id,...entry.data()}));
}
export async function decideRequest(id,approve) {
  const user=await member();
  if (approve) await update(null,user,id);
  else await store.deleteDoc(store.doc(db,'requests',id));
}
export async function listUsers() {
  if (!(await member()).admin) throw new Error('Administrator access is required.');
  const snapshot = await store.getDocs(store.collection(db,'members'));
  return snapshot.docs.map(entry => ({ email:entry.id, role:entry.data().role }))
    .sort((first, second) => first.email.localeCompare(second.email));
}
export async function removeScouter(email) {
  if (!(await member()).admin) throw new Error('Administrator access is required.');
  const entry = store.doc(db, 'members', email);
  await store.runTransaction(db, async transaction => {
    const current = await transaction.get(entry);
    if (!current.exists()) return;
    if (current.data().role !== 'scouter') throw new Error('Only Scouter access can be removed here.');
    transaction.delete(entry);
  });
}

export async function invite(email) {
  const target=email.trim().toLowerCase();
  if (!/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(target)) throw new Error('Enter a valid email address.');
  const ref=store.doc(db,'members',target);
  await store.runTransaction(db,async transaction=>{
    const existing=await transaction.get(ref);
    if (!existing.exists()) transaction.set(ref,{role:'scouter'});
  });
  return target;
}
export async function sendSetupEmail(email) {
  if (!(await member()).admin) throw new Error('Administrator access is required.');
  const target = await invite(email);
  try {
    await sdk.sendSignInLinkToEmail(auth, target, {
      url:new URL('./', location.href).href,
      handleCodeInApp:true
    });
  } catch (error) {
    if (['auth/too-many-requests','auth/quota-exceeded'].includes(error.code)) {
      throw new Error('Firebase’s email limit was reached. Try again later.');
    }
    throw error;
  }
  return target;
}
export async function signOut() { await sdk.signOut(auth); }
