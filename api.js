// Portal data layer (Supabase).
// The only layer that knows where the data comes from. Settings are in config.js.

const SESSION_STORE = 'portal_sb';
const PKCE_STORE = 'portal_pkce';

function projectUrl() {
  if (!SUPABASE_URL.startsWith('https://')) throw new Error('SUPABASE_URL is not set in config.js');
  // Only a publishable key is accepted, so a secret key is never sent by mistake.
  if (!SUPABASE_KEY.startsWith('sb_publishable_')) {
    throw new Error('SUPABASE_KEY in config.js must be the publishable key (sb_publishable_...)');
  }
  return SUPABASE_URL.replace(/\/+$/, '');
}

// The publishable key goes in "apikey". "Authorization" only carries a user's token.
async function call(path, { body, token, method } = {}) {
  const url = projectUrl() + path;
  const options = { method: method || (body ? 'POST' : 'GET'), headers: { apikey: SUPABASE_KEY } };
  if (token) options.headers.Authorization = 'Bearer ' + token;
  if (body) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const res = await fetch(url, options);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const message = data && (data.message || data.error_description || data.msg || data.error);
    const error = new Error(message || 'Supabase error ' + res.status);
    error.status = res.status;
    throw error;
  }
  return data;
}

// ---------- Session (kept for this browser tab only; the Discord token is never stored) ----------
let session = null;
try { session = JSON.parse(sessionStorage.getItem(SESSION_STORE)); } catch (e) { /* ignore */ }

function keepSession(value) {
  session = value;
  try {
    if (value) sessionStorage.setItem(SESSION_STORE, JSON.stringify(value));
    else sessionStorage.removeItem(SESSION_STORE);
  } catch (e) { /* without storage the session lasts until reload */ }
}

const tokensFrom = (data, marker) => ({
  marker, // what app.js uses to tell one sign-in from another; it is not a secret key
  access_token: data.access_token,
  refresh_token: data.refresh_token,
  expires_at: Date.now() + data.expires_in * 1000,
});

let refreshing = null; // a single renewal at a time: each refresh token works only once

async function accessToken(marker) {
  if (!session || session.marker !== marker) throw new Error('You are signed out. Sign in again');
  if (Date.now() > session.expires_at - 60000) {
    if (!refreshing) {
      const old = session;
      refreshing = call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: old.refresh_token } })
        .then(data => { if (session === old) keepSession(tokensFrom(data, old.marker)); })
        .finally(() => { refreshing = null; });
    }
    await refreshing;
    if (!session || session.marker !== marker) throw new Error('You are signed out. Sign in again');
  }
  return session.access_token;
}

const rpc = async (marker, name, args) =>
  call('/rest/v1/rpc/' + name, { body: args || {}, token: await accessToken(marker) });

// ---------- Discord sign-in through Supabase (PKCE) ----------
const base64Url = bytes => btoa(String.fromCharCode(...bytes))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomText = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

async function startLogin(redirectTo) {
  const base = projectUrl();
  const verifier = randomText();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(PKCE_STORE, verifier);
  location.assign(base + '/auth/v1/authorize?' + new URLSearchParams({
    provider: 'discord',
    redirect_to: redirectTo,
    scopes: 'guilds.members.read',
    code_challenge: base64Url(new Uint8Array(digest)),
    code_challenge_method: 's256',
  }));
}

// Returns the marker of the new session.
async function finishLogin(authCode) {
  let verifier = null;
  try {
    verifier = sessionStorage.getItem(PKCE_STORE);
    sessionStorage.removeItem(PKCE_STORE);
  } catch (e) { /* handled below */ }
  // Only a sign-in started in this tab can be completed.
  if (!verifier) throw new Error('Sign-in could not be verified. Please try again');
  const data = await call('/auth/v1/token?grant_type=pkce', {
    body: { auth_code: authCode, code_verifier: verifier },
  });
  try {
    if (!data.provider_token) throw new Error('Discord did not return an authorization');
    await call('/functions/v1/discord-sync', {
      body: { provider_token: data.provider_token }, token: data.access_token,
    });
  } catch (err) {
    await call('/auth/v1/logout?scope=local', { method: 'POST', token: data.access_token }).catch(() => {});
    throw err;
  }
  keepSession(tokensFrom(data, randomText()));
  return session.marker;
}

async function signOut(marker) {
  if (!session || session.marker !== marker) return;
  let token = session.access_token;
  try { token = await accessToken(marker); } catch (e) { /* try with the current one */ }
  keepSession(null); // the browser forgets the session even if the server cannot be reached
  await call('/rest/v1/rpc/sign_out', { body: {}, token }).catch(() => {});
  await call('/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => {});
}

// ---------- Data ----------
const catalogList = (table, nameColumn) =>
  call(`/rest/v1/${table}?select=id,name:${nameColumn},category,image_url&order=${nameColumn}`);

// The interface expects an empty text, not null, when there is no price.
const withPrices = rows => rows
  .map(x => ({ ...x, price_points: x.price_points ?? '', price_auec: x.price_auec ?? '' }));
const listings = async type =>
  withPrices(await call('/rest/v1/rpc/public_listings', { body: { listing_type: type } }));

const saveArgs = d => ({
  p_item: d.item, p_item_id: d.item_id, p_version: d.version || '', p_is_new: d.is_new === true,
});

const notYet = async () => { throw new Error('Not available yet in the Supabase test version'); };

const api = {
  getItemCatalog: () => catalogList('item_catalog', 'item_name'),
  getServiceCatalog: () => catalogList('service_catalog', 'service_name'),
  getOffers: () => listings('item'),
  getServices: () => listings('service'),
  getEvents: () => call('/rest/v1/events?select=id,title,description,starts_at,ends_at,location&order=starts_at'),
  startLogin,
  finishLogin,
  logout: signOut,
  me: marker => rpc(marker, 'me'),
  setHandle: (marker, handle) => rpc(marker, 'set_handle', { new_handle: handle }),
  getMembers: marker => rpc(marker, 'member_list'),
  getMemberEvents: marker => rpc(marker, 'member_events'),
  getInventory: marker => rpc(marker, 'vault_list'),
  getAdminCatalog: marker => rpc(marker, 'admin_catalog'),
  saveCatalogItem: d => rpc(d.code, 'save_catalog_item', saveArgs(d)),
  getAdminInventory: async marker => (await rpc(marker, 'admin_inventory'))
    .map(x => ({ ...x, unit_cost_points: x.unit_cost_points ?? '' })),
  saveInventory: d => rpc(d.code, 'save_inventory', saveArgs(d)),
  getAdminLog: marker => rpc(marker, 'admin_log_list'),

  // Home, events, priority and missions
  getLatestListings: async () => withPrices(await call('/rest/v1/rpc/latest_listings', { body: {} })),
  getAdminEvents: marker => rpc(marker, 'admin_events'),
  saveEvent: d => rpc(d.code, 'save_event', saveArgs(d)),
  setPriority: (marker, id, priority) => rpc(marker, 'set_priority', { p_item_id: id, p_priority: priority }),
  getMissions: marker => rpc(marker, 'missions_list'),
  getAdminMissions: marker => rpc(marker, 'admin_missions'),
  saveMission: d => rpc(d.code, 'save_mission', saveArgs(d)),
  getMyPosts: async marker => withPrices(await rpc(marker, 'my_posts')),
  createPost: d => rpc(d.code, 'create_post', {
    p_type: d.type, p_catalog_id: d.catalog_id, p_description: d.description,
    p_price_points: String(d.price_points || ''), p_price_auec: String(d.price_auec || ''),
    p_as_org: d.as_org === true,
  }),
  deactivatePost: (marker, type, id) => rpc(marker, 'deactivate_post', { p_type: type, p_post_id: id }),

  // Requests
  getMyRequests: marker => rpc(marker, 'my_requests'),
  createRequest: d => rpc(d.code, 'create_request', {
    p_post_type: d.post_type, p_post_id: d.post_id, p_currency: d.currency,
    p_expected_amount: Number(d.expected_amount),
  }),
  updateRequest: (marker, id, decision) =>
    rpc(marker, 'update_request', { p_request_id: id, p_decision: decision }),

  // Wallet and sales to the organization
  getWallet: marker => rpc(marker, 'wallet'),
  createTransfer: d => rpc(d.code, 'create_transfer', {
    p_client_id: d.client_id, p_recipient: d.recipient, p_amount: String(d.amount), p_reason: d.reason,
  }),
  getBuyList: marker => rpc(marker, 'buy_list'),
  getMySales: marker => rpc(marker, 'my_sales'),
  getPendingSales: marker => rpc(marker, 'pending_sales'),
  createSale: (marker, lines, notes) => rpc(marker, 'create_sale', { p_lines: lines, p_notes: notes }),
  reviewSale: d => rpc(d.code, 'review_sale', {
    p_sale_id: d.sale_id, p_decision: d.decision,
    p_awarded_akp: String(d.awarded_akp ?? ''), p_note: d.note || '',
  }),

  // Notifications and admin
  getNotifications: marker => rpc(marker, 'my_notifications'),
  markRead: (marker, ids) => rpc(marker, 'mark_read', { p_ids: ids.map(String) }),
  getAdminRequests: marker => rpc(marker, 'admin_requests'),
  adminCancel: d => rpc(d.code, 'admin_cancel', {
    p_request_id: d.request_id, p_status: d.status, p_buyer_ok: d.buyer_ok,
    p_seller_ok: d.seller_ok, p_reason: d.reason,
  }),
};

// Access codes do not exist in Supabase, so that button is hidden.
document.head.insertAdjacentHTML('beforeend', '<style>#code-toggle,#login{display:none!important}</style>');
