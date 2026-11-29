// Única capa que sabe de dónde vienen los datos.
// Pegá acá la URL de tu aplicación web (termina en /exec).
const API_URL = 'PEGAR_URL_AQUI';

async function apiGet(action) {
  if (!API_URL.startsWith('https://')) throw new Error('Falta configurar API_URL en api.js');
  const res = await fetch(API_URL + '?action=' + encodeURIComponent(action));
  if (!res.ok) throw new Error('Error HTTP ' + res.status);
  const body = await res.json();
  if (!body.ok) throw new Error(body.error);
  return body.data;
}

async function apiPost(payload) {
  if (!API_URL.startsWith('https://')) throw new Error('Falta configurar API_URL en api.js');
  // text/plain evita la consulta previa CORS, que Apps Script no responde.
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Error HTTP ' + res.status);
  const body = await res.json();
  if (!body.ok) throw new Error(body.error);
  return body.data;
}

const api = {
  getCatalog: () => apiGet('catalog'),
  createPost: (post) => apiPost({ ...post, action: 'createPost' }),
  getInventory: () => apiGet('inventory'),
  getOffers: () => apiGet('offers'),
  getServices: () => apiGet('services'),
  getEvents: () => apiGet('events'),
};
