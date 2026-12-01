const $ = id => document.getElementById(id);
const state = { code: null, user: null, view: 'home', tab: 'offers', list: false };
// Every view or session change invalidates earlier loads,
// so a slow response cannot overwrite the current screen.
let renderId = 0;

// User text is always inserted as text, never as HTML.
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function card(...children) {
  const node = el('article', undefined, 'card');
  node.append(...children.filter(Boolean));
  return node;
}
// In-app replacement for the browser confirm box. Resolves to true or false.
function askConfirm(message) {
  const dialog = $('confirm-dialog');
  if (dialog.open) return Promise.resolve(false);
  $('confirm-message').textContent = message;
  dialog.returnValue = ''; // Escape closes the dialog and counts as "no"
  dialog.showModal();
  $('confirm-cancel').focus(); // the safe option is the default
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}

// Floating notices: success messages fade on their own; others stay until dismissed.
let noticeTimer;
new MutationObserver(() => {
  clearTimeout(noticeTimer);
  const text = $('status').textContent;
  const success = /^(Published|Sale (submitted|approved|rejected)|Request updated|Handle saved|Sent |This transfer had|Item saved|Event saved|Mission saved|Priority |Request cancelled)/.test(text);
  $('status').classList.toggle('success', success);
  $('notice').hidden = !text;
  if (success) noticeTimer = setTimeout(() => { $('status').textContent = ''; }, 6000);
}).observe($('status'), { childList: true });
$('notice-close').onclick = () => { $('status').textContent = ''; };
$('confirm-ok').onclick = () => $('confirm-dialog').close('ok');
$('confirm-cancel').onclick = () => $('confirm-dialog').close();

function rsiLink(handle) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(handle))) return null;
  const a = el('a', 'RSI profile: ' + handle + ' ↗');
  a.href = 'https://robertsspaceindustries.com/citizens/' + encodeURIComponent(handle);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
// Only files in the img/ folder or https URLs are accepted.
function imageSrc(value) {
  const url = String(value || '').trim();
  if (/^img\/[A-Za-z0-9_-]+\.(webp|png|jpe?g)$/i.test(url)) return url;
  return /^https:\/\/\S+$/i.test(url) ? url : null;
}
// Returns null when there is no image; if loading fails, it is removed and the plain background stays.
function image(value, alt, className, onError) {
  const src = imageSrc(value);
  if (!src) return null;
  const img = el('img', undefined, className);
  img.alt = alt;
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => { img.remove(); if (onError) onError(); };
  img.src = src;
  return img;
}

function openDetail(x) {
  const isOrg = x.seller_type === 'org';
  const missing = el('p', 'Image not available', 'muted');
  missing.hidden = !!imageSrc(x.image_url);
  const parts = [
    image(x.image_url, x.title, 'detail-image', () => { missing.hidden = false; }),
    missing, el('h2', x.title), el('p', x.description, 'description'), price(x),
    x.seller ? el('p', 'Posted by: ' + x.seller, 'muted') : null,
    x.seller && !isOrg ? rsiLink(x.seller) : null,
  ];
  $('detail-body').replaceChildren(...parts.filter(Boolean), ...requestButtons(x));
  $('detail').showModal();
}

// Card with a background image; opens from its button or by clicking it.
function imageCard(x, ...body) {
  const open = el('button', 'View listing');
  open.onclick = () => openDetail(x);
  // Same structure for every listing: title bar on top, fields anchored at the bottom.
  const header = el('div', undefined, 'listing-title');
  const title = el('h3', x.title);
  title.title = x.title;
  header.append(title);
  const content = el('div', undefined, 'listing-body');
  const actions = el('div', undefined, 'listing-actions');
  actions.append(open);
  content.append(...body, actions);
  const node = card(header, content);
  node.classList.add('listing', 'clickable');
  const bg = image(x.image_url, '', 'card-bg');
  if (bg) node.prepend(bg);
  node.addEventListener('click', e => { if (!e.target.closest('a, button')) openDetail(x); });
  return node;
}
// A line that keeps its place even when there is nothing to show.
function listingLine(content, className) {
  const line = el('div', undefined, 'listing-line' + (className ? ' ' + className : ''));
  if (content) line.append(content);
  return line;
}

// Request buttons shown inside a public listing. The server repeats every check.
function requestButtons(x) {
  if (!x.seller) return []; // own listings view
  if (!state.user) return [el('p', 'Sign in to request this listing.', 'muted')];
  if (state.user.needs_handle) return [el('p', 'Set your handle to send requests.', 'muted')];
  if (x.seller_type !== 'org' && x.seller === state.user.handle) return [el('p', 'This is your listing.', 'muted')];
  const options = [];
  if (state.user.is_member && x.price_points !== '') options.push(['AKP', x.price_points, 'AKP']);
  if (x.price_auec !== '') options.push(['AUEC', x.price_auec, 'aUEC']);
  if (!options.length) return [el('p', 'This listing only accepts AKP from members.', 'muted')];
  // Errors are shown inside the dialog, which covers the page status line.
  const message = el('p', '', 'muted');
  message.setAttribute('role', 'status');
  const bar = el('div', undefined, 'toolbar');
  bar.append(...options.map(([currency, amount, name]) => {
    const button = el('button', `Request for ${formatNumber(amount)} ${name}`, 'primary');
    button.onclick = async () => {
      if (!await askConfirm(`Send a request for "${x.title}" for ${formatNumber(amount)} ${name}?`)) return;
      const buttons = bar.querySelectorAll('button');
      buttons.forEach(b => { b.disabled = true; });
      message.textContent = 'Sending…';
      const code = state.code;
      try {
        await api.createRequest({ code, post_type: x.type, post_id: x.id, currency, expected_amount: amount });
        if (code !== state.code) return;
        message.textContent = 'Request sent. Follow it in your account menu, under Requests.';
        refreshUser();
      } catch (err) {
        message.textContent = err.message;
        buttons.forEach(b => { b.disabled = false; });
      }
    };
    return button;
  }));
  return [bar, message];
}

function requestCard(r) {
  const name = r.currency === 'AKP' ? 'AKP' : 'aUEC';
  const labels = {
    pending: 'Pending', accepted: 'Accepted', completed: 'Completed',
    rejected: 'Rejected', cancelled: 'Cancelled',
  };
  const buttons = el('div', undefined, 'toolbar');
  const texts = { accept: 'Accept', reject: 'Reject', cancel: 'Cancel request', confirm: 'Confirm completion' };
  const questions = {
    accept: 'Accept this request?' + (r.is_org ? ' You will be responsible for it.' : ''),
    reject: 'Reject this request?',
    cancel: 'Cancel this request?',
    confirm: 'Confirm that delivery AND payment are done? This cannot be undone.' +
      (r.currency === 'AKP' ? ' AKP move when both parties confirm.' : ''),
  };
  r.actions.forEach(action => {
    const button = el('button', texts[action], action === 'accept' || action === 'confirm' ? 'primary' : undefined);
    button.onclick = async () => {
      if (!await askConfirm(questions[action])) return;
      buttons.querySelectorAll('button').forEach(b => { b.disabled = true; });
      const code = state.code;
      try {
        await api.updateRequest(code, r.id, action);
        if (code !== state.code) return;
        $('status').textContent = 'Request updated.';
        render();
      } catch (err) {
        $('status').textContent = err.message;
        buttons.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
    buttons.append(button);
  });
  const role = r.side === 'buyer' ? 'Seller: ' : 'Buyer: ';
  const contact = r.is_org && r.side === 'buyer' ? r.handler : r.counterpart;
  return card(...[
    el('h3', r.title),
    el('p', labels[r.status] || r.status, 'status-' + r.status),
    el('p', formatNumber(r.amount) + ' ' + name, r.currency === 'AKP' ? 'akp' : 'price'),
    el('p', role + r.counterpart + (r.handler ? ' (handled by ' + r.handler + ')' : '')),
    contact && r.status === 'accepted' ? rsiLink(contact) : null,
    r.status === 'accepted'
      ? el('p', `Your OK: ${r.my_ok ? 'done' : 'pending'} · Other party: ${r.other_ok ? 'done' : 'pending'}`, 'muted') : null,
    r.status === 'accepted' && r.currency === 'AUEC' ? el('p', 'Pay in game before confirming.', 'muted') : null,
    el('p', new Date(r.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
    r.actions.length ? buttons : null,
  ].filter(Boolean));
}

// One server call fills both lists.
function renderRequests() {
  const code = state.code;
  refreshUser();
  const data = api.getMyRequests(code);
  const id = ++renderId;
  [['received-list', 'received'], ['sent-list', 'sent']].forEach(async ([boxId, key]) => {
    const box = $(boxId);
    box.replaceChildren(el('p', 'Loading…', 'muted'));
    try {
      const list = (await data)[key];
      if (id !== renderId) return;
      box.replaceChildren(...(list.length ? list.map(requestCard) : [el('p', 'Nothing here yet', 'muted')]));
    } catch (err) {
      if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
    }
  });
}

function updatePreview() {
  const id = $('post-form').elements.catalog_id.value;
  const entry = catalog.find(c => String(c.id) === id);
  const text = el('p', !entry ? 'Choose an option to see its image' : 'No valid image for this option', 'muted');
  const img = entry && image(entry.image_url, 'Preview of ' + entry.name, 'detail-image', () => {
    text.textContent = 'The image could not be loaded';
    $('preview').replaceChildren(text);
  });
  $('preview').replaceChildren(img || text);
}
let catalog = [];
let catalogId = 0;

// Price line with the AKP amount highlighted in its own color.
function price(x) {
  const parts = [];
  if (x.price_points !== '') parts.push(el('span', formatNumber(x.price_points) + ' AKP (members)', 'akp'));
  if (x.price_auec !== '') parts.push(el('span', formatNumber(x.price_auec) + ' aUEC (external)'));
  const line = el('p', undefined, 'price');
  parts.forEach((part, index) => {
    if (index) line.append(el('span', ' / ', 'price-separator'));
    line.append(part);
  });
  return line;
}
const formatNumber = value => Number(value).toLocaleString('en-US');

async function fill(containerId, load, toCard) {
  const id = ++renderId;
  const box = $(containerId);
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    const data = await load();
    if (id !== renderId) return;
    box.replaceChildren(...(data.length ? data.map(toCard) : [el('p', 'Nothing here yet', 'muted')]));
    applySearch();
  } catch (err) {
    if (id === renderId) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}

function applySearch() {
  const term = $('search').value.toLowerCase();
  $('shop-list').querySelectorAll('article').forEach(c => {
    c.hidden = !c.textContent.toLowerCase().includes(term);
  });
}

function postCard(x) {
  const isOrg = x.seller_type === 'org';
  return imageCard(x, el('p', x.description, 'summary'), price(x),
    listingLine('Posted by: ' + x.seller, 'muted'),
    listingLine(isOrg ? el('span', 'Official organization listing', 'muted') : rsiLink(x.seller)));
}

function myPostCard(x) {
  const button = el('button', 'Remove');
  button.onclick = async () => {
    if (!await askConfirm('Remove "' + x.title + '"?')) return;
    button.disabled = true;
    const code = state.code;
    try {
      await api.deactivatePost(code, x.type, x.id);
      if (code === state.code) render();
    } catch (err) {
      $('status').textContent = err.message;
      button.disabled = false;
    }
  };
  const label = (x.type === 'item' ? 'Item' : 'Service') + (x.seller_type === 'org' ? ' · Organization' : '');
  const node = imageCard(x, el('p', x.description, 'summary'), price(x), listingLine(label, 'muted'));
  node.querySelector('.listing-actions').append(button);
  return node;
}

// Every tab of the shop page belongs to one section.
const SECTIONS = {
  offers: 'market', services: 'market', publish: 'market',
  sell: 'org', inventory: 'org', review: 'org',
  mine: 'account', wallet: 'account', requests: 'account',
  admin_events: 'admin', admin_missions: 'admin',
  admin_inventory: 'admin', admin_items: 'admin', admin_requests: 'admin', admin_log: 'admin',
};
const TITLES = { market: 'Market', org: 'Org Trade', account: 'My account', admin: 'Admin' };
const ADMIN_TABS = ['admin_inventory', 'admin_items', 'admin_events', 'admin_missions', 'admin_requests', 'admin_log'];

function updateTabs() {
  const section = SECTIONS[state.tab];
  const isMember = !!(state.user && state.user.is_member);
  const canReview = !!(state.user && state.user.can_review);
  $('section-title').textContent = TITLES[section];
  $('new-listing').hidden = !(state.user && section === 'market');
  document.querySelectorAll('#tabs [data-tab]').forEach(b => {
    const allowed = { review: canReview, wallet: isMember }[b.dataset.tab];
    b.hidden = b.dataset.group !== section || allowed === false;
    b.setAttribute('aria-pressed', b.dataset.tab === state.tab);
  });
}

function renderShop() {
  updateTabs();
  const publishing = state.tab === 'publish';
  const selling = state.tab === 'sell';
  const reviewing = state.tab === 'review';
  const wallet = state.tab === 'wallet';
  const requests = state.tab === 'requests';
  const admin = ADMIN_TABS.includes(state.tab);
  const special = publishing || selling || reviewing || wallet || requests || admin;
  ADMIN_TABS.forEach(tab => { $(tab + '-panel').hidden = state.tab !== tab; });
  $('requests-panel').hidden = !requests;
  $('post-form').hidden = !publishing;
  $('sell-panel').hidden = !selling;
  $('review-list').hidden = !reviewing;
  $('wallet-panel').hidden = !wallet;
  ['shop-list', 'layout', 'search'].forEach(id => { $(id).hidden = special; });
  if (selling) { renderSell(); return; }
  if (wallet) { renderWallet(); return; }
  if (requests) { renderRequests(); return; }
  if (admin) { renderAdmin(); return; }
  if (reviewing) { refreshUser(); fill('review-list', () => api.getPendingSales(state.code), reviewCard); return; }
  if (publishing) { ++renderId; loadCatalog(); return; }
  const tabs = {
    offers: [api.getOffers, postCard],
    services: [api.getServices, postCard],
    inventory: [() => api.getInventory(state.code), x => card(el('h3', x.item_name), el('p', x.category, 'muted'), el('p', stockText(x)))],
    mine: [() => api.getMyPosts(state.code), myPostCard],
  };
  fill('shop-list', ...tabs[state.tab]);
}

function walletCard(entry) {
  const delta = Number(entry.delta);
  // Hide the internal sale ID from the reason.
  const reason = String(entry.reason)
    .replace(/^(Sale to organization) .*/, '$1')
    .replace(/ \[(request|transfer) [^\]]*\]$/, '');
  return card(
    el('h3', (delta > 0 ? '+' : '') + formatNumber(delta) + ' AKP', delta > 0 ? 'status-approved' : 'status-rejected'),
    el('p', reason),
    el('p', [new Date(entry.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
      entry.by && 'by ' + entry.by].filter(Boolean).join(' · '), 'muted'));
}

async function loadRecipients() {
  const code = state.code;
  const select = $('transfer-form').elements.recipient;
  try {
    const members = await api.getMembers(code);
    if (code !== state.code) return;
    const selected = select.value;
    const names = members.map(m => String(m.handle))
      .filter(h => h.toLowerCase() !== String(state.user.handle).toLowerCase())
      .sort((a, b) => a.localeCompare(b));
    select.replaceChildren(new Option('Choose a member', ''), ...names.map(h => new Option(h, h)));
    if (names.includes(selected)) select.value = selected;
  } catch (err) {
    if (code !== state.code) return;
    select.replaceChildren(new Option('Could not load members', ''));
    $('status').textContent = err.message;
  }
}

// The same unconfirmed transfer keeps its reference, even after a reload,
// so pressing Send again cannot move the AKP twice.
let unconfirmed = null;
function transferReference(key) {
  try { unconfirmed = JSON.parse(sessionStorage.getItem('portal_transfer')) || unconfirmed; } catch (e) { /* ignore */ }
  if (!unconfirmed || unconfirmed.key !== key) unconfirmed = { key, id: crypto.randomUUID() };
  try { sessionStorage.setItem('portal_transfer', JSON.stringify(unconfirmed)); } catch (e) { /* ignore */ }
  return unconfirmed.id;
}
function clearTransferReference() {
  unconfirmed = null;
  try { sessionStorage.removeItem('portal_transfer'); } catch (e) { /* ignore */ }
}

function renderWallet() {
  loadRecipients();
  const code = state.code;
  $('wallet-balance').textContent = '';
  fill('wallet-list', async () => {
    const wallet = await api.getWallet(code);
    if (code === state.code && state.tab === 'wallet') {
      $('wallet-balance').textContent = formatNumber(wallet.balance) + ' AKP';
      $('wallet-detail').textContent = 'Reserved: ' + formatNumber(wallet.reserved) +
        ' AKP · Available: ' + formatNumber(wallet.available) + ' AKP';
      state.user.points_balance = wallet.balance;
      updateHeader();
    }
    return wallet.entries;
  }, walletCard);
}

// ---------- Admin panel ----------
const INVENTORY_FIELDS = ['catalog_item_id', 'location', 'stock', 'unit_cost_points', 'notes'];
let adminCatalog = []; // the item list, as last loaded
let editingEntry = null; // same idea as "editing", for the item list
let editing = null; // { id, version } of the item being edited, or the reference of a new one

const stockText = item => 'Stock: ' + item.stock + (item.unit ? ' ' + item.unit : '');

// Disabled items are offered only when the row being edited already uses them.
function fillInventorySelect(selected) {
  const select = $('inventory-form').elements.catalog_item_id;
  const entries = adminCatalog
    .filter(c => c.active || String(c.id) === String(selected))
    .sort((a, b) => a.item_name.localeCompare(b.item_name));
  select.replaceChildren(new Option('Choose an item', ''),
    ...entries.map(c => new Option(`${c.item_name} (${c.category}, ${c.unit})`, c.id)));
  select.value = entries.some(c => String(c.id) === String(selected)) ? selected : '';
  showInventoryItem();
}

function showInventoryItem() {
  const id = $('inventory-form').elements.catalog_item_id.value;
  const entry = adminCatalog.find(c => String(c.id) === id);
  $('stock-label').textContent = entry ? `Stock (${entry.unit})` : 'Stock';
  $('inventory-item-info').textContent = entry
    ? `Category: ${entry.category}`
    : 'Missing an item? Add it first in the Item list tab.';
}

function resetInventoryForm() {
  editing = null;
  $('inventory-form').reset();
  $('inventory-title').textContent = 'Add item';
  fillInventorySelect('');
}

function editItem(item) {
  editing = { id: item.id, version: item.version };
  const form = $('inventory-form');
  INVENTORY_FIELDS.forEach(f => { form.elements[f].value = item[f] === undefined ? '' : item[f]; });
  // Older entries are not linked yet: suggest the list item with the same name.
  const sameName = adminCatalog.find(c => c.item_name.toLowerCase() === String(item.item_name).toLowerCase());
  fillInventorySelect(item.catalog_item_id || (sameName ? sameName.id : ''));
  $('inventory-title').textContent = 'Edit item: ' + item.item_name;
  form.scrollIntoView({ block: 'start' });
  form.elements.catalog_item_id.focus();
}

function inventoryCard(item) {
  const button = el('button', 'Edit');
  button.onclick = () => editItem(item);
  return card(...[
    el('h3', item.item_name), el('p', item.category, 'muted'), el('p', stockText(item)),
    item.catalog_item_id ? null : el('p', 'Not linked to the item list. Edit it to link it.', 'status-pending'),
    item.location ? el('p', 'Location: ' + item.location) : null,
    item.unit_cost_points !== '' ? el('p', 'Unit cost: ' + formatNumber(item.unit_cost_points) + ' AKP', 'akp') : null,
    item.notes ? el('p', item.notes, 'description') : null,
    button,
  ].filter(Boolean));
}

function adminRequestCard(r) {
  const parts = [
    el('h3', r.title), el('p', r.status === 'pending' ? 'Pending' : 'Accepted', 'status-' + r.status),
    el('p', formatNumber(r.amount) + (r.currency === 'AKP' ? ' AKP' : ' aUEC')),
    el('p', `Buyer: ${r.buyer} · Seller: ${r.seller}`),
    el('p', `Buyer OK: ${r.buyer_ok ? 'yes' : 'no'} · Seller OK: ${r.seller_ok ? 'yes' : 'no'}`, 'muted'),
    el('p', new Date(r.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
  ];
  if (r.is_own) return card(...parts, el('p', 'You are part of this request. Another admin must resolve it.', 'muted'));
  const reason = el('input');
  reason.maxLength = 300;
  const label = el('label', 'Reason for cancelling');
  label.append(reason);
  const button = el('button', 'Cancel request');
  button.onclick = async () => {
    if (!reason.value.trim()) { $('status').textContent = 'Enter a reason.'; return; }
    const warning = r.buyer_ok || r.seller_ok
      ? 'WARNING: one party already confirmed. Delivery or payment may have happened. '
      : '';
    const release = r.status === 'accepted' && r.currency === 'AKP' ? ' The reserved AKP will be released.' : '';
    if (!await askConfirm(`${warning}Cancel the request for "${r.title}"?${release} This cannot be undone.`)) return;
    button.disabled = true;
    const code = state.code;
    try {
      await api.adminCancel({
        code, request_id: r.id, reason: reason.value,
        status: r.status, buyer_ok: r.buyer_ok, seller_ok: r.seller_ok,
      });
      if (code !== state.code) return;
      $('status').textContent = 'Request cancelled.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      button.disabled = false;
    }
  };
  return card(...parts, label, button);
}

function logCard(entry) {
  const names = {
    inventory_add: 'Vault item added', inventory_edit: 'Vault item edited',
    catalog_add: 'Item list: item added', catalog_edit: 'Item list: item edited',
    request_cancel: 'Request cancelled', catalog_priority: 'Item list: priority changed',
    event_add: 'Event added', event_edit: 'Event edited',
    mission_add: 'Mission added', mission_edit: 'Mission edited',
  };
  const details = el('details');
  details.append(el('summary', 'Details'), el('p', entry.details, 'description'));
  return card(el('h3', names[entry.action] || entry.action),
    el('p', 'By ' + entry.admin + ' · ' +
      new Date(entry.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
    details);
}

// ----- Item list -----
function resetCatalogForm() {
  editingEntry = null;
  $('catalog-form').reset();
  $('catalog-title').textContent = 'Add item to the list';
}

function catalogData(form) {
  const f = form.elements;
  return {
    item_name: f.item_name.value, category: f.category.value, unit: f.unit.value,
    image_url: f.image_url.value, active: f.active.checked, buying: f.active.checked && f.buying.checked,
  };
}

function editEntry(entry) {
  editingEntry = { id: entry.id, version: entry.version };
  const f = $('catalog-form').elements;
  ['item_name', 'category', 'unit', 'image_url'].forEach(k => { f[k].value = entry[k]; });
  f.active.checked = entry.active;
  f.buying.checked = entry.buying;
  f.buying.disabled = !entry.active;
  $('catalog-title').textContent = 'Edit item: ' + entry.item_name;
  $('catalog-form').scrollIntoView({ block: 'start' });
  f.item_name.focus();
}

async function toggleBuying(entry, button) {
  button.disabled = true;
  const code = state.code;
  const { id, version, ...item } = entry;
  item.buying = !entry.buying;
  $('status').textContent = 'Saving…';
  try {
    await api.saveCatalogItem({ code, item, item_id: id, version, is_new: false });
    if (code !== state.code) return;
    // The open form would now hold an outdated copy of this item.
    if (editingEntry && editingEntry.id === id) resetCatalogForm();
    $('status').textContent = 'Item saved.';
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
    button.disabled = false;
  }
}

async function togglePriority(entry, button) {
  button.disabled = true;
  const code = state.code;
  $('status').textContent = 'Saving…';
  try {
    await api.setPriority(code, entry.id, !entry.priority);
    if (code !== state.code) return;
    $('status').textContent = entry.priority ? 'Priority removed.' : 'Priority set.';
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
    button.disabled = false;
  }
}

function catalogCard(entry) {
  const edit = el('button', 'Edit');
  edit.onclick = () => editEntry(entry);
  const toggle = el('button', entry.buying ? 'Stop buying' : 'Start buying', entry.buying ? '' : 'primary');
  toggle.hidden = !entry.active;
  toggle.onclick = () => toggleBuying(entry, toggle);
  const actions = el('div', undefined, 'catalog-actions');
  const star = el('button', entry.priority ? '★ Priority' : '☆ Set priority', entry.priority ? 'priority-on' : '');
  star.hidden = !entry.buying;
  star.setAttribute('aria-pressed', String(!!entry.priority));
  star.onclick = () => togglePriority(entry, star);
  actions.append(toggle, star, edit);
  const status = !entry.active ? el('p', 'Disabled', 'status-rejected')
    : entry.buying ? el('p', 'Buying now', 'status-approved') : el('p', 'Not buying', 'muted');
  return card(el('h3', entry.item_name), el('p', `${entry.category} · ${entry.unit}`, 'muted'), status, actions);
}

function showCatalog() {
  if (!adminCatalog.length) return;
  const term = $('catalog-search').value.trim().toLowerCase();
  const filter = $('catalog-filter').value;
  const matches = {
    all: () => true, buying: c => c.buying, priority: c => c.priority,
    'not-buying': c => c.active && !c.buying, disabled: c => !c.active,
  }[filter];
  const shown = adminCatalog
    .filter(c => matches(c) && `${c.item_name} ${c.category}`.toLowerCase().includes(term))
    .sort((a, b) => a.category.localeCompare(b.category) || a.item_name.localeCompare(b.item_name));
  $('admin-catalog-list').replaceChildren(
    ...(shown.length ? shown.map(catalogCard) : [el('p', 'No items match', 'muted')]));
}

// Loads the item list for both the inventory selector and the Item list tab.
async function loadAdminCatalog(code) {
  const entries = await api.getAdminCatalog(code);
  if (code !== state.code) return null;
  adminCatalog = entries;
  $('category-options').replaceChildren(
    ...[...new Set(entries.map(c => c.category))].sort().map(name => new Option(name)));
  fillInventorySelect($('inventory-form').elements.catalog_item_id.value);
  return entries;
}

async function renderCatalog(code) {
  const box = $('admin-catalog-list');
  if (!box.children.length) box.replaceChildren(el('p', 'Loading…', 'muted'));
  try {
    if (!await loadAdminCatalog(code)) return;
    if (adminCatalog.length) showCatalog();
    else box.replaceChildren(el('p', 'Nothing here yet', 'muted'));
  } catch (err) {
    if (code === state.code) box.replaceChildren(el('p', 'Could not load: ' + err.message));
  }
}

$('catalog-search').oninput = showCatalog;
$('catalog-filter').onchange = showCatalog;
$('catalog-new').onclick = resetCatalogForm;
$('catalog-form').elements.active.onchange = e => {
  const buying = e.target.form.elements.buying;
  buying.disabled = !e.target.checked;
  if (buying.disabled) buying.checked = false;
};
$('catalog-form').addEventListener('reset', e => { e.target.elements.buying.disabled = false; });
$('catalog-form').addEventListener('submit', async e => {
  e.preventDefault();
  const item = catalogData(e.target);
  if (!editingEntry) editingEntry = { id: crypto.randomUUID(), isNew: true };
  const target = editingEntry;
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Saving…';
  const code = state.code;
  try {
    await api.saveCatalogItem({ code, item, item_id: target.id, version: target.version, is_new: !!target.isNew });
    if (code !== state.code) return;
    if (editingEntry === target) resetCatalogForm();
    $('status').textContent = 'Item saved.';
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
  } finally {
    button.disabled = false;
  }
});

function renderAdmin() {
  const code = state.code;
  if (state.tab === 'admin_inventory') {
    fill('admin-inventory-list', () => api.getAdminInventory(code), inventoryCard);
    loadAdminCatalog(code).catch(err => {
      if (code === state.code) $('status').textContent = err.message;
    });
  }
  if (state.tab === 'admin_items') renderCatalog(code);
  if (state.tab === 'admin_events') fill('admin-events-list', () => api.getAdminEvents(code), adminEventCard);
  if (state.tab === 'admin_missions') {
    fill('admin-missions-list', () => api.getAdminMissions(code), adminMissionCard);
    loadMissionItems(code);
  }
  if (state.tab === 'admin_requests') fill('admin-requests-list', () => api.getAdminRequests(code), adminRequestCard);
  if (state.tab === 'admin_log') fill('admin-log-list', () => api.getAdminLog(code), logCard);
}

$('inventory-new').onclick = resetInventoryForm;
$('inventory-form').elements.catalog_item_id.onchange = showInventoryItem;
$('inventory-form').addEventListener('submit', async e => {
  e.preventDefault();
  const item = Object.fromEntries(new FormData(e.target));
  // A new item keeps the same reference if the request has to be retried.
  if (!editing) editing = { id: crypto.randomUUID(), isNew: true };
  const target = editing;
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Saving…';
  const code = state.code;
  try {
    await api.saveInventory({ code, item, item_id: target.id, version: target.version, is_new: !!target.isNew });
    if (code !== state.code) return;
    if (editing === target) resetInventoryForm();
    $('status').textContent = 'Item saved.';
    render();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
  } finally {
    button.disabled = false;
  }
});

// ---------- Notifications ----------
let shownNotifications = [];
let notificationLoad = 0;

async function markRead(ids) {
  const code = state.code;
  if (!ids.length) return;
  try {
    await api.markRead(code, ids);
    if (code === state.code) await refreshUser();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}

function notificationItem(n) {
  const item = el('button', undefined, n.is_read ? 'notification' : 'notification unread');
  item.type = 'button';
  item.append(el('span', n.message), el('small',
    new Date(n.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) +
    (n.is_read ? '' : ' · New'), 'muted'));
  item.onclick = async e => {
    e.stopPropagation();
    // The page changes first; marking as read happens afterwards.
    if (SECTIONS[n.target_tab]) {
      state.view = 'shop';
      state.tab = n.target_tab;
      $('status').textContent = '';
      render();
    }
    if (!n.is_read) await markRead([n.id]);
  };
  return item;
}

async function loadNotifications() {
  const code = state.code;
  const id = ++notificationLoad;
  const box = $('notification-list');
  box.replaceChildren(el('p', 'Loading…', 'muted'));
  $('notification-read').hidden = true;
  try {
    const list = await api.getNotifications(code);
    if (id !== notificationLoad || code !== state.code) return;
    shownNotifications = list;
    box.replaceChildren(...(list.length ? list.map(notificationItem) : [el('p', 'No notifications yet', 'muted')]));
    $('notification-read').hidden = !list.some(n => !n.is_read);
  } catch (err) {
    if (id === notificationLoad && code === state.code) {
      box.replaceChildren(el('p', 'Could not load: ' + err.message));
    }
  }
}

$('bell').onclick = () => {
  const open = $('notification-panel').hidden;
  closeMenus();
  $('notification-panel').hidden = !open;
  $('bell').setAttribute('aria-expanded', open);
  if (open) { refreshUser(); loadNotifications(); }
};
// Refresh also reloads the screen data counters.
$('notification-refresh').onclick = () => { refreshUser(); loadNotifications(); };
$('notification-read').onclick = async () => {
  $('notification-read').disabled = true;
  // Only what is on screen, so newer notifications stay unread.
  await markRead(shownNotifications.filter(n => !n.is_read).map(n => n.id));
  $('notification-read').disabled = false;
  if (!$('notification-panel').hidden) loadNotifications();
};

function closeMenus() {
  $('notification-panel').hidden = true;
  $('bell').setAttribute('aria-expanded', 'false');
  $('account-menu').hidden = true;
  $('who').setAttribute('aria-expanded', 'false');
  $('nav').classList.remove('open');
  $('menu-toggle').setAttribute('aria-expanded', 'false');
}

// Loads the item or service list that matches the type selector.
async function loadCatalog() {
  const form = $('post-form');
  const type = form.elements.type.value;
  const select = form.elements.catalog_id;
  const id = ++catalogId;
  $('catalog-label').textContent = type === 'item' ? 'Item name' : 'Service';
  catalog = [];
  select.replaceChildren(new Option('Loading…', ''));
  updatePreview();
  try {
    const entries = await (type === 'item' ? api.getItemCatalog() : api.getServiceCatalog());
    if (id !== catalogId) return;
    catalog = entries;
    select.replaceChildren(new Option('Choose an option', ''),
      ...entries.map(c => new Option(`${c.name} (${c.category})`, c.id)));
  } catch (err) {
    if (id !== catalogId) return;
    select.replaceChildren(new Option('Could not load', ''));
    $('status').textContent = err.message;
  }
}

// ---------- Home page ----------
const orgLink = (url, text, className) => {
  if (!/^https:\/\/\S+$/i.test(url || '')) return null;
  const a = el('a', text, 'btn' + (className ? ' ' + className : ''));
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
};
const amount = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });

function timeLeft(value) {
  const hours = (new Date(value) - Date.now()) / 3600000;
  if (hours < 1) return 'less than 1 hour';
  if (hours < 48) return Math.floor(hours) + (hours < 2 ? ' hour' : ' hours');
  return Math.floor(hours / 24) + ' days';
}

function missionCard(m) {
  const note = {
    running: 'Ends in ' + timeLeft(m.ends_at) + ' · ' + dateText(m.ends_at),
    upcoming: 'Starts ' + dateText(m.starts_at),
    ended: 'Ended ' + dateText(m.ends_at),
    closed: 'Closed',
  }[m.phase];
  const rows = m.items.map(i => {
    const done = Number(i.delivered) >= Number(i.target);
    const row = el('div', undefined, 'goal' + (done ? ' done' : ''));
    const label = el('div', undefined, 'goal-label');
    label.append(el('span', i.name),
      el('span', `${done ? '✓ ' : ''}${amount(i.delivered)} / ${amount(i.target)} ${i.unit}`));
    const bar = el('progress');
    bar.max = Number(i.target);
    bar.value = Math.min(Number(i.delivered), Number(i.target));
    bar.setAttribute('aria-label', i.name + ' progress');
    row.append(label, bar);
    return row;
  });
  return card(...[
    el('h3', m.title),
    el('p', note, m.phase === 'running' ? 'akp' : 'muted'),
    m.description ? el('p', m.description, 'description') : null,
    ...rows,
  ].filter(Boolean));
}

function statCard(label, value, detail, tab, highlight) {
  const node = el('button', undefined, 'stat' + (highlight ? ' highlight' : ''));
  node.dataset.view = 'shop';
  node.dataset.tab = tab;
  node.append(el('span', label, 'muted'), el('strong', value), el('span', detail, 'muted'));
  return node;
}

function buyingPanel(items) {
  if (!items.length) return card(el('p', 'The Org is not buying anything right now.', 'muted'));
  const list = el('ul', undefined, 'buy-list');
  items.slice(0, 10).forEach(i => {
    const row = el('li', undefined, i.priority ? 'is-priority' : '');
    const name = el('span', i.name);
    const tags = el('span', undefined, 'tags');
    if (i.priority) tags.append(el('span', '★ Priority', 'tag tag-priority'));
    if (i.mission) tags.append(el('span', 'Mission', 'tag'));
    tags.append(el('span', i.unit, 'muted'));
    row.append(name, tags);
    list.append(row);
  });
  const more = items.length > 10 ? el('p', `+ ${items.length - 10} more in Sell to Org`, 'muted') : null;
  return card(...[list, more].filter(Boolean));
}

function renderHome() {
  const id = renderId;
  const code = state.code;
  const user = state.user;
  const isMember = !!(user && user.is_member);
  $('hero-greeting').hidden = !user;
  $('hero-greeting').textContent = user
    ? 'Welcome back' + (user.handle ? ', ' + user.handle : '') : '';
  $('hero-title').textContent = ORG.name;
  $('hero-tagline').textContent = ORG.tagline;
  $('hero-actions').replaceChildren(...[
    user ? null : orgLink(ORG.discordInvite, 'Join our Discord ↗', 'discord'),
    orgLink(ORG.rsiOrgUrl, 'Our RSI page ↗'),
  ].filter(Boolean));
  const logo = imageSrc(ORG.logo);
  $('hero-logo').hidden = !logo;
  if (logo) { $('hero-logo').src = logo; $('hero-logo').onerror = () => { $('hero-logo').hidden = true; }; }
  // Visitors see who we are; members see what is going on.
  $('home-about').hidden = isMember;
  $('about-text').textContent = ORG.about;
  $('about-activities').replaceChildren(...ORG.activities.map(a => card(el('h3', a.title), el('p', a.text, 'muted'))));
  $('home-member').hidden = !isMember;
  $('home-summary').hidden = !isMember;
  $('home-listings-box').hidden = true;

  // Each block loads on its own, so one failure does not empty the page.
  const block = async (boxId, load, show) => {
    $(boxId).replaceChildren(el('p', 'Loading…', 'muted'));
    try {
      const data = await load();
      if (id === renderId && code === state.code) show($(boxId), data);
    } catch (err) {
      if (id === renderId && code === state.code) {
        $(boxId).replaceChildren(el('p', 'Could not load: ' + err.message, 'muted'));
      }
    }
  };
  block('home-events', upcomingEvents, (box, events) => {
    box.replaceChildren(...(events.length ? events.slice(0, 3).map(eventCard)
      : [el('p', 'No upcoming events yet.', 'muted')]));
  });
  block('home-listings', api.getLatestListings, (box, posts) => {
    box.replaceChildren(...posts.map(postCard));
    $('home-listings-box').hidden = !posts.length;
  });
  if (!isMember) return;
  $('home-missions-box').hidden = false;
  block('home-missions', () => api.getMissions(code), (box, missions) => {
    box.replaceChildren(...(missions.length ? missions.map(missionCard)
      : [card(el('p', 'No active missions right now.', 'muted'))]));
  });
  block('home-buying', () => api.getBuyList(code), (box, items) => box.replaceChildren(buyingPanel(items)));
  block('home-summary', () => Promise.all([api.getWallet(code), api.me(code)]), (box, [wallet, me]) => {
    state.user = me;
    updateHeader();
    const alerts = me.request_alerts || 0;
    const reviews = me.pending_reviews || 0;
    box.replaceChildren(...[
      statCard('Available AKP', formatNumber(wallet.available),
        Number(wallet.reserved) ? formatNumber(wallet.reserved) + ' reserved' : 'Open wallet', 'wallet'),
      statCard('Requests', String(alerts), alerts ? 'waiting for your OK' : 'nothing waiting for you', 'requests', alerts),
      me.can_review ? statCard('Sales to review', String(reviews),
        reviews ? 'waiting for review' : 'all reviewed', 'review', reviews) : null,
    ].filter(Boolean));
  });
}

// ---------- Events and missions (admins) ----------
const pad = n => String(n).padStart(2, '0');
// The date fields work in the time zone of this device; the server stores the exact moment.
const toInput = value => {
  if (!value) return '';
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromInput = value => (value ? new Date(value).toISOString() : '');

let editingEvent = null;
let editingMission = null;

function resetEventForm() {
  editingEvent = null;
  $('event-form').reset();
  $('event-form-title').textContent = 'Add event';
}

function editEventEntry(x) {
  editingEvent = { id: x.id, version: x.version };
  const f = $('event-form').elements;
  ['title', 'description', 'location', 'visibility', 'status'].forEach(k => { f[k].value = x[k]; });
  f.starts_at.value = toInput(x.starts_at);
  f.ends_at.value = toInput(x.ends_at);
  $('event-form-title').textContent = 'Edit event: ' + x.title;
  $('event-form').scrollIntoView({ block: 'start' });
  f.title.focus();
}

function adminEventCard(x) {
  const edit = el('button', 'Edit');
  edit.onclick = () => editEventEntry(x);
  const past = new Date(x.ends_at || x.starts_at) < new Date();
  const status = x.status === 'cancelled' ? el('p', 'Cancelled', 'status-rejected')
    : past ? el('p', 'Past', 'muted') : el('p', 'Visible', 'status-approved');
  return card(el('p', dateText(x.starts_at), 'price'), el('h3', x.title),
    el('p', x.visibility === 'public' ? 'Everyone' : 'Members only', 'muted'), status, edit);
}

// Shared by both forms: one save at a time, and a retry reuses the same new id.
async function saveEntry(button, target, send, done, message) {
  button.disabled = true;
  $('status').textContent = 'Saving…';
  const code = state.code;
  try {
    await send({ code, item_id: target.id, version: target.version, is_new: !!target.isNew });
    if (code !== state.code) return;
    done();
    $('status').textContent = message;
    renderAdmin();
  } catch (err) {
    if (code === state.code) $('status').textContent = 'Not saved: ' + err.message;
  } finally {
    button.disabled = false;
  }
}

$('event-new').onclick = resetEventForm;
$('event-form').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target.elements;
  const item = {
    title: f.title.value, description: f.description.value, location: f.location.value,
    starts_at: fromInput(f.starts_at.value), ends_at: fromInput(f.ends_at.value),
    visibility: f.visibility.value, status: f.status.value,
  };
  if (!editingEvent) editingEvent = { id: crypto.randomUUID(), isNew: true };
  const target = editingEvent;
  saveEntry(e.target.querySelector('[type=submit]'), target, d => api.saveEvent({ ...d, item }),
    () => { if (editingEvent === target) resetEventForm(); }, 'Event saved.');
});

let missionOptions = []; // the item list, for the mission selectors

function missionItemOptions(select, selected) {
  // Disabled items stay available only in rows that already use them.
  const entries = missionOptions.filter(c => c.active || c.id === selected)
    .sort((a, b) => a.item_name.localeCompare(b.item_name));
  select.replaceChildren(new Option('Choose an item', ''),
    ...entries.map(c => new Option(`${c.item_name} (${c.category}, ${c.unit})`, c.id)));
  // Keep the saved choice even while the list is still loading.
  if (selected && !entries.some(c => c.id === selected)) select.append(new Option('Loading item…', selected));
  select.value = selected || '';
}

function addMissionLine(line) {
  if ($('mission-lines').children.length >= 20) return;
  const row = el('div', undefined, 'sale-line');
  const select = el('select');
  select.required = true;
  select.setAttribute('aria-label', 'Mission item');
  missionItemOptions(select, line && line.item_id);
  const target = el('input');
  Object.assign(target, { type: 'number', min: '0.01', step: '0.01', required: true, placeholder: 'Target' });
  target.setAttribute('aria-label', 'Target quantity');
  if (line) target.value = line.target;
  const remove = el('button', 'Remove');
  remove.type = 'button';
  remove.onclick = () => {
    row.remove();
    if (!$('mission-lines').children.length) addMissionLine();
  };
  row.append(select, target, remove);
  $('mission-lines').append(row);
}

async function loadMissionItems(code) {
  try {
    const entries = await api.getAdminCatalog(code);
    if (code !== state.code) return;
    missionOptions = entries;
    $('mission-lines').querySelectorAll('select').forEach(s => missionItemOptions(s, s.value));
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}

function resetMissionForm() {
  editingMission = null;
  $('mission-form').reset();
  $('mission-form-title').textContent = 'Add mission';
  $('mission-lines').replaceChildren();
  addMissionLine();
}

function editMissionEntry(m) {
  editingMission = { id: m.id, version: m.version };
  const f = $('mission-form').elements;
  ['title', 'description', 'status'].forEach(k => { f[k].value = m[k]; });
  f.starts_at.value = toInput(m.starts_at);
  f.ends_at.value = toInput(m.ends_at);
  $('mission-lines').replaceChildren();
  m.items.forEach(addMissionLine);
  $('mission-form-title').textContent = 'Edit mission: ' + m.title;
  $('mission-form').scrollIntoView({ block: 'start' });
  f.title.focus();
}

function adminMissionCard(m) {
  const edit = el('button', 'Edit');
  edit.onclick = () => editMissionEntry(m);
  const node = missionCard(m);
  node.append(edit);
  return node;
}

document.querySelectorAll('[data-range]').forEach(button => {
  button.onclick = () => {
    const f = $('mission-form').elements;
    if (!f.starts_at.value) f.starts_at.value = toInput(new Date());
    const end = new Date(f.starts_at.value);
    if (button.dataset.range === 'week') end.setDate(end.getDate() + 7);
    else {
      // Same day next month, or its last day when that month is shorter.
      const day = end.getDate();
      end.setDate(1);
      end.setMonth(end.getMonth() + 1);
      end.setDate(Math.min(day, new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate()));
    }
    f.ends_at.value = toInput(end);
  };
});
$('mission-add-line').onclick = () => addMissionLine();
$('mission-new').onclick = resetMissionForm;
$('mission-form').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target.elements;
  const item = {
    title: f.title.value, description: f.description.value, status: f.status.value,
    starts_at: fromInput(f.starts_at.value), ends_at: fromInput(f.ends_at.value),
    items: [...$('mission-lines').children].map(row => ({
      item_id: row.querySelector('select').value, target: row.querySelector('input').value,
    })),
  };
  if (!editingMission) editingMission = { id: crypto.randomUUID(), isNew: true };
  const target = editingMission;
  saveEntry(e.target.querySelector('[type=submit]'), target, d => api.saveMission({ ...d, item }),
    () => { if (editingMission === target) resetMissionForm(); }, 'Mission saved.');
});

// ---------- Sales to the organization ----------
let buyList = [];

function updateHeader() {
  const unread = (state.user && state.user.unread_notifications) || 0;
  $('bell').hidden = !state.user;
  $('admin-nav').hidden = !(state.user && state.user.is_admin);
  $('bell-count').hidden = !unread;
  $('bell-count').textContent = unread;
  $('bell').setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
  const isMember = !!(state.user && state.user.is_member);
  $('who').hidden = !state.user;
  $('who').replaceChildren(...(state.user ? [
    el('span', state.user.handle || 'New user'),
    isMember ? el('span', formatNumber(state.user.points_balance) + ' AKP', 'akp balance')
             : el('span', 'External', 'muted'),
    state.user.request_alerts ? el('span', String(state.user.request_alerts), 'badge') : '',
    el('span', '▾', 'muted'),
  ] : []));
  const pending = state.user && state.user.can_review && state.user.pending_reviews;
  const suffix = pending ? ' (' + state.user.pending_reviews + ')' : '';
  $('review-tab').textContent = 'Review sales' + suffix;
  const alerts = state.user && state.user.request_alerts;
  const label = 'Requests' + (alerts ? ' (' + alerts + ')' : '');
  $('requests-tab').textContent = label;
  $('requests-menu').textContent = label;
  $('org-nav').textContent = 'Org Trade' + suffix;
  // Permissions may have changed after a refresh.
  if (state.view === 'shop') updateTabs();
}

// Reloads balance, permissions and the pending counter.
async function refreshUser() {
  const code = state.code;
  try {
    const user = await api.me(code);
    if (code !== state.code) return;
    state.user = user;
    updateHeader();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}

function addSaleLine() {
  if ($('sale-lines').children.length >= Math.min(30, buyList.length)) return;
  const row = el('div', undefined, 'sale-line');
  const select = el('select');
  select.required = true;
  select.setAttribute('aria-label', 'Item');
  select.append(new Option('Choose an item', ''),
    ...buyList.map(i => new Option(`${i.priority ? '★ ' : ''}${i.name} (${i.category}, ${i.unit})` +
      (i.priority ? ' · Priority' : '') + (i.mission ? ' · Mission' : ''), i.id)));
  const quantity = el('input');
  Object.assign(quantity, { type: 'number', min: '0.01', step: '0.01', required: true, placeholder: 'Quantity' });
  quantity.setAttribute('aria-label', 'Quantity');
  const remove = el('button', 'Remove');
  remove.type = 'button';
  remove.onclick = () => {
    row.remove();
    if (!$('sale-lines').children.length) addSaleLine();
  };
  row.append(select, quantity, remove);
  $('sale-lines').append(row);
}

function resetSaleForm() {
  $('sale-form').reset();
  $('sale-lines').replaceChildren();
  if (buyList.length) addSaleLine();
}

async function renderSell() {
  const code = state.code;
  refreshUser();
  fill('my-sales', () => api.getMySales(code), saleCard);
  try {
    const items = await api.getBuyList(code);
    if (code !== state.code) return;
    // Keep what the user already typed unless the list changed.
    const changed = JSON.stringify(items) !== JSON.stringify(buyList);
    buyList = items;
    $('sale-empty').hidden = !!items.length;
    ['sale-lines', 'add-line'].forEach(id => { $(id).hidden = !items.length; });
    $('sale-form').querySelector('[type=submit]').disabled = !items.length;
    if (changed || !$('sale-lines').children.length) resetSaleForm();
  } catch (err) {
    if (code === state.code) $('status').textContent = err.message;
  }
}

function saleSummary(sale) {
  const list = el('ul');
  list.append(...sale.lines.map(l => el('li', `${l.item_name}: ${formatNumber(l.quantity)} ${l.unit}`)));
  return [
    el('p', new Date(sale.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), 'muted'),
    list,
    sale.notes ? el('p', 'Notes: ' + sale.notes, 'description') : null,
  ];
}

function saleCard(sale) {
  const status = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected' }[sale.status] || sale.status;
  return card(el('h3', status, 'status-' + sale.status), ...saleSummary(sale),
    sale.status === 'approved' ? el('p', '+' + formatNumber(sale.awarded_akp) + ' AKP', 'akp') : null,
    sale.reviewer ? el('p', 'Reviewed by: ' + sale.reviewer, 'muted') : null,
    sale.review_note ? el('p', 'Reviewer note: ' + sale.review_note) : null);
}

function reviewCard(sale) {
  const award = el('input');
  Object.assign(award, { type: 'number', min: '1', step: '1' });
  const note = el('input');
  note.maxLength = 500;
  const awardLabel = el('label', 'AKP to award');
  awardLabel.append(award);
  const noteLabel = el('label', 'Note (required to reject)');
  noteLabel.append(note);
  const approve = el('button', 'Approve', 'primary');
  const reject = el('button', 'Reject');
  const actions = el('div', undefined, 'toolbar');
  actions.append(approve, reject);

  const send = async decision => {
    if (decision === 'approve' && !/^[1-9][0-9]*$/.test(award.value)) {
      $('status').textContent = 'Enter the AKP to award as a whole number.';
      return;
    }
    if (decision === 'reject' && !note.value.trim()) {
      $('status').textContent = 'Add a note explaining the rejection.';
      return;
    }
    const question = decision === 'approve'
      ? `Award ${formatNumber(award.value)} AKP to ${sale.seller}?`
      : `Reject the sale from ${sale.seller}?`;
    if (!await askConfirm(question)) return;
    approve.disabled = reject.disabled = true;
    const code = state.code;
    try {
      await api.reviewSale({ code, sale_id: sale.id, decision, awarded_akp: award.value, note: note.value });
      if (code !== state.code) return;
      $('status').textContent = decision === 'approve' ? 'Sale approved.' : 'Sale rejected.';
      render();
    } catch (err) {
      $('status').textContent = err.message;
      approve.disabled = reject.disabled = false;
    }
  };
  approve.onclick = () => send('approve');
  reject.onclick = () => send('reject');
  return card(el('h3', 'Sale from ' + sale.seller), ...saleSummary(sale), awardLabel, noteLabel, actions);
}

const dateText = value => new Date(value).toLocaleString('en-GB',
  { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function upcomingEvents() {
  const code = state.code;
  const isMember = state.user && state.user.is_member;
  const lists = await Promise.all([api.getEvents(), isMember ? api.getMemberEvents(code) : []]);
  return lists.flat()
    .filter(x => new Date(x.ends_at || x.starts_at) >= new Date())
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
}

function eventCard(x) {
  const now = new Date(x.starts_at) <= new Date();
  return card(...[
    el('p', (now ? 'Happening now · ' : '') + dateText(x.starts_at), 'price'),
    el('h3', x.title),
    x.description ? el('p', x.description, 'description') : null,
    x.location ? el('p', x.location, 'muted') : null,
  ].filter(Boolean));
}

function renderEvents() {
  fill('events-list', upcomingEvents, eventCard);
}

function render() {
  const isMember = !!(state.user && state.user.is_member);
  if (state.view === 'members' && !isMember) state.view = 'home';
  if (!state.user && ['mine', 'publish', 'requests'].includes(state.tab)) state.tab = 'offers';
  if (ADMIN_TABS.includes(state.tab) && !(state.user && state.user.is_admin)) state.tab = 'offers';
  if (['sell', 'inventory', 'wallet'].includes(state.tab) && !isMember) state.tab = 'offers';
  if (state.tab === 'review' && !(state.user && state.user.can_review)) state.tab = 'offers';
  document.querySelectorAll('[data-member]').forEach(n => { n.hidden = !isMember; });
  document.querySelectorAll('[data-user]').forEach(n => { n.hidden = !state.user; });
  document.querySelectorAll('[data-admin]').forEach(n => { n.hidden = !(state.user && state.user.is_admin); });
  document.querySelectorAll('[data-page]').forEach(n => { n.hidden = n.dataset.page !== state.view; });
  document.querySelectorAll('#nav button').forEach(b => {
    const current = b.dataset.view === state.view &&
      (state.view !== 'shop' || b.dataset.section === SECTIONS[state.tab]);
    if (current) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('discord-login').hidden = !!state.user;
  $('code-toggle').hidden = !!state.user;
  if (state.user) $('login').hidden = true;
  $('handle-form').hidden = !(state.user && state.user.needs_handle);
  $('logout').hidden = !state.user;
  $('as-org').hidden = !(state.user && state.user.can_post_org);
  updateHeader();
  // Leaving a section removes its private data from the page.
  $('members-list').replaceChildren();
  $('events-list').replaceChildren();
  $('shop-list').replaceChildren();
  $('my-sales').replaceChildren();
  $('review-list').replaceChildren();
  $('wallet-list').replaceChildren();
  $('wallet-balance').textContent = '';
  $('wallet-detail').textContent = '';
  $('received-list').replaceChildren();
  $('sent-list').replaceChildren();
  ['admin-inventory-list', 'admin-catalog-list', 'admin-requests-list', 'admin-log-list',
    'admin-events-list', 'admin-missions-list', 'home-missions', 'home-buying', 'home-events',
    'home-listings', 'home-summary'].forEach(id => $(id).replaceChildren());
  if (!state.user) {
    $('notification-list').replaceChildren(); shownNotifications = [];
    resetEventForm(); resetMissionForm();
  }
  closeMenus();
  ++renderId;
  if (state.view === 'home') renderHome();
  if (state.view === 'shop') renderShop();
  if (state.view === 'events') renderEvents();
  if (state.view === 'members') {
    fill('members-list', () => api.getMembers(state.code),
      m => card(el('h3', m.handle), el('p', [m.rank, m.division].filter(Boolean).join(' · '), 'muted'), rsiLink(m.handle)));
  }
}

function saveCode(code) {
  try {
    if (code) sessionStorage.setItem('portal_code', code);
    else sessionStorage.removeItem('portal_code');
  } catch (e) { /* no storage: the session lasts until reload */ }
}

async function login(code) {
  const button = $('login').querySelector('button');
  button.disabled = true;
  $('status').textContent = 'Signing in…';
  try {
    state.user = await api.me(code);
    state.code = code;
    saveCode(code);
    $('login').reset();
    $('status').textContent = '';
    render();
  } catch (err) {
    $('status').textContent = 'Sign-in failed: ' + err.message;
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('click', e => {
  const target = e.target.closest('[data-view], [data-tab]');
  if (!target) {
    if (!e.target.closest('#who, #account-menu, #menu-toggle, #nav, #bell, #notification-panel')) closeMenus();
    return;
  }
  if (target.dataset.view) state.view = target.dataset.view;
  if (target.dataset.tab) state.tab = target.dataset.tab;
  $('status').textContent = '';
  render();
  // Counters update while browsing; these three tabs already refresh on their own.
  const selfRefreshing = state.view === 'shop' && ['sell', 'review', 'requests'].includes(state.tab);
  if (state.user && !selfRefreshing) refreshUser();
});
$('who').onclick = () => {
  const open = $('account-menu').hidden;
  closeMenus();
  $('account-menu').hidden = !open;
  $('who').setAttribute('aria-expanded', open);
};
$('menu-toggle').onclick = () => {
  const open = !$('nav').classList.contains('open');
  closeMenus();
  $('nav').classList.toggle('open', open);
  $('menu-toggle').setAttribute('aria-expanded', open);
};
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });
$('login').addEventListener('submit', e => { e.preventDefault(); login(e.target.elements.code.value.trim()); });
$('logout').onclick = () => {
  // Also ends the session on the server.
  if (state.code) api.logout(state.code).catch(() => { /* it expires by itself */ });
  state.code = state.user = null;
  adminCatalog = [];
  resetInventoryForm();
  resetCatalogForm();
  $('catalog-search').value = '';
  buyList = [];
  resetSaleForm();
  saveCode(null);
  $('post-form').reset();
  $('transfer-form').reset();
  $('transfer-form').elements.recipient.replaceChildren(new Option('Loading…', ''));
  loadCatalog();
  $('detail').close();
  $('status').textContent = '';
  render();
};
$('search').addEventListener('input', applySearch);
$('post-form').elements.catalog_id.addEventListener('change', updatePreview);
$('post-form').elements.type.addEventListener('change', loadCatalog);
$('detail-close').onclick = () => $('detail').close();
$('layout').onclick = () => {
  state.list = !state.list;
  $('shop-list').classList.toggle('list', state.list);
  $('layout').textContent = state.list ? 'View as cards' : 'View as list';
};
$('transfer-form').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  data.reason = data.reason.trim();
  if (!data.reason) { $('status').textContent = 'Enter a reason.'; return; }
  if (!await askConfirm(`Send ${formatNumber(data.amount)} AKP to ${data.recipient}? This cannot be undone.`)) return;
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Sending…';
  const code = state.code;
  try {
    const result = await api.createTransfer({
      ...data, code,
      client_id: transferReference(JSON.stringify([state.user.handle, data.recipient, data.amount, data.reason])),
    });
    clearTransferReference();
    if (code !== state.code) return;
    form.reset();
    $('status').textContent = result.repeated
      ? 'This transfer had already been sent. It was not sent again.'
      : `Sent ${formatNumber(data.amount)} AKP to ${data.recipient}.`;
    renderWallet();
  } catch (err) {
    if (code === state.code) {
      $('status').textContent = 'Not confirmed: ' + err.message + '. Check your history before trying again.';
    }
  } finally {
    button.disabled = false;
  }
});
$('add-line').onclick = addSaleLine;
$('sale-form').addEventListener('submit', async e => {
  e.preventDefault();
  const lines = [...$('sale-lines').children].map(row => ({
    item_id: row.querySelector('select').value,
    quantity: row.querySelector('input').value,
  }));
  if (!lines.length) { $('status').textContent = 'The item list is not available yet.'; return; }
  if (new Set(lines.map(l => l.item_id)).size !== lines.length) {
    $('status').textContent = 'Each item can appear only once.';
    return;
  }
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  $('status').textContent = 'Submitting…';
  const code = state.code;
  try {
    await api.createSale(code, lines, e.target.elements.notes.value);
    if (code !== state.code) return;
    resetSaleForm();
    $('status').textContent = 'Sale submitted for review.';
    render();
  } catch (err) {
    $('status').textContent = 'Could not submit: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
$('post-form').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  data.code = state.code;
  data.as_org = !!(state.user && state.user.can_post_org && form.elements.as_org.checked);
  if (!data.price_points && !data.price_auec) { $('status').textContent = 'Enter at least one price.'; return; }
  const button = form.querySelector('button');
  button.disabled = true;
  $('status').textContent = 'Publishing…';
  try {
    await api.createPost(data);
    if (data.code !== state.code) return;
    form.reset();
    loadCatalog();
    $('status').textContent = 'Published.';
    state.tab = 'mine';
    render();
  } catch (err) {
    $('status').textContent = 'Could not publish: ' + err.message;
  } finally {
    button.disabled = false;
  }
});

// ---------- Discord sign-in ----------
// Must be listed in Supabase: Authentication > URL Configuration > Redirect URLs.
const redirectUri = location.origin + location.pathname.replace(/index\.html$/, '');

async function startDiscordLogin() {
  const button = $('discord-login');
  button.disabled = true;
  try {
    await api.startLogin(redirectUri);
  } catch (err) {
    $('status').textContent = 'Could not start Discord sign-in: ' + err.message;
    button.disabled = false;
  }
}

// Handles the return from Discord. Returns true if this load was a return.
async function finishDiscordLogin() {
  const params = new URLSearchParams(location.search);
  // Errors can arrive after "?" or after "#".
  const fragment = new URLSearchParams(location.hash.slice(1));
  const problem = params.get('error_description') || params.get('error') ||
    fragment.get('error_description') || fragment.get('error');
  if (!params.has('code') && !problem) return false;
  history.replaceState(null, '', location.pathname); // remove the code from the address bar
  if (problem) {
    $('status').textContent = 'Discord sign-in failed: ' + problem.slice(0, 200);
    return true;
  }
  $('status').textContent = 'Signing in with Discord…';
  $('discord-login').disabled = true;
  try {
    await login(await api.finishLogin(params.get('code')));
  } catch (err) {
    $('status').textContent = 'Sign-in failed: ' + err.message;
  } finally {
    $('discord-login').disabled = false;
  }
  return true;
}

$('discord-login').onclick = startDiscordLogin;
$('code-toggle').onclick = () => { $('login').hidden = !$('login').hidden; };
$('handle-form').addEventListener('submit', async e => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  const code = state.code;
  try {
    await api.setHandle(code, e.target.elements.handle.value.trim());
    await refreshUser();
    if (code !== state.code) return;
    $('status').textContent = 'Handle saved.';
    render();
  } catch (err) {
    $('status').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

resetMissionForm();
render();
finishDiscordLogin().then(returned => {
  if (returned) return;
  let saved = null;
  try { saved = sessionStorage.getItem('portal_code'); } catch (e) { /* ignore */ }
  if (saved) login(saved);
});

// ---------- Animated background ----------
// Optional files: media/background.webp (still image) and media/background.webm (video).
// The still image comes from CSS; without any file only the gradient is shown.
(function setupBackground() {
  const video = $('bg-video');
  const toggle = $('motion-toggle');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let paused = reduced;
  try {
    const stored = localStorage.getItem('portal_motion');
    if (stored) paused = stored === 'off';
  } catch (e) { /* ignore */ }
  let loaded = false;
  function apply() {
    toggle.textContent = paused ? 'Play background' : 'Pause background';
    if (paused) { video.pause(); return; }
    if (!loaded) { loaded = true; video.src = 'media/background.webm'; }
    video.play().catch(() => { /* autoplay blocked: the still image stays */ });
  }
  video.addEventListener('loadeddata', () => video.classList.add('ready'));
  video.addEventListener('error', () => { video.classList.remove('ready'); toggle.hidden = true; });
  toggle.onclick = () => {
    paused = !paused;
    try { localStorage.setItem('portal_motion', paused ? 'off' : 'on'); } catch (e) { /* ignore */ }
    apply();
  };
  apply();
})();
