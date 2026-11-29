// Única capa que sabe de dónde vienen los datos.
// Pegá acá la URL de tu aplicación web (termina en /exec).
const API_URL = 'https://script.google.com/macros/s/AKfycby6DxsotATwUgIQh9hxIGswAON89pKIXCRw-ieJEILbcie-fAmJM3o5uQUOAFofGuzAgw/exec';

async function apiGet(action) {
  if (!API_URL.startsWith('https://')) throw new Error('Falta configurar API_URL en api.js');
  const res = await fetch(API_URL + '?action=' + encodeURIComponent(action));
  if (!res.ok) throw new Error('Error HTTP ' + res.status);
  const body = await res.json();
  if (!body.ok) throw new Error(body.error);
  return body.data;
}

const api = {
  getInventory: () => apiGet('inventory'),
  getOffers: () => apiGet('offers'),
  getServices: () => apiGet('services'),
  getEvents: () => apiGet('events'),
};
