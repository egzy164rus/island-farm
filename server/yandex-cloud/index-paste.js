/* Хуторок · платежи VK · v88
   Вставить целиком в файл index.js в редакторе Cloud Functions.
   Точка входа: index.handler */
const crypto = require('crypto');

const ITEMS = {
  gems_250:   { title: '250 самоцветов',   price: 15  },
  gems_700:   { title: '700 самоцветов',   price: 35  },
  gems_1600:  { title: '1600 самоцветов',  price: 70  },
  gems_4000:  { title: '4000 самоцветов',  price: 150 },
  vip_7:      { title: 'VIP на неделю',    price: 28  },
  vip_30:     { title: 'VIP на месяц',     price: 85  },
  vip_365:    { title: 'VIP на год',       price: 570 },
  pack_boost_x5:  { title: 'x5 Ускорение ×5', price: 21 },
  pack_fert_x20:  { title: 'Удобрение ×20',   price: 18 },
  pack_repair_x3: { title: 'Ремкомплект ×3',  price: 25 },
  pack_energy_x5: { title: 'Энергетик ×5',    price: 17 },
  decor_golden_field: { title: 'Золотые поля',        price: 49 },
  decor_aurora:       { title: 'Северное сияние',     price: 42 },
  perk_no_ads:        { title: 'Без рекламы навсегда', price: 42 },
};

function verifySign(params, secret){
  const sign = params.sign;
  if (!sign) return false;
  const rest = {};
  for (const k in params) if (k !== 'sign') rest[k] = params[k];
  const sorted = Object.keys(rest).sort().map(k => k + '=' + rest[k]).join('');
  const hash = crypto.createHash('md5').update(sorted + secret).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(String(sign))); }
  catch (e) { return hash === sign; }
}

function handlePayment(params, env){
  const SECRET = env.VK_APP_SECRET || '';
  const APP_ID = env.VK_APP_ID || '';

  if (!SECRET) {
    console.error('VK_APP_SECRET не задан');
    return { error: { error_code: 1, error_msg: 'not configured', critical: true } };
  }
  if (!verifySign(params, SECRET)) {
    console.error('подпись неверна');
    return { error: { error_code: 10, error_msg: 'invalid sign', critical: true } };
  }
  if (APP_ID && String(params.app_id) !== String(APP_ID)) {
    console.error('чужое приложение: ' + params.app_id);
    return { error: { error_code: 4, error_msg: 'wrong app', critical: true } };
  }

  const type = params.notification_type;

  if (type === 'get_item') {
    const it = ITEMS[params.item];
    if (!it) {
      console.error('неизвестный товар: ' + params.item);
      return { error: { error_code: 20, error_msg: 'unknown item', critical: true } };
    }
    console.log('get_item ' + params.item + ' -> ' + it.price + ' голосов');
    return { response: { title: it.title, price: it.price } };
  }

  if (type === 'order_status_change') {
    if (String(params.status) === '1') {
      console.log('ОПЛАЧЕНО user=' + params.user_id + ' item=' + params.item + ' order=' + params.order_id);
    } else {
      console.log('ОТМЕНЕНО user=' + params.user_id + ' order=' + params.order_id);
    }
    return { response: { order_id: params.order_id, app_order_id: params.order_id } };
  }

  console.log('неизвестный тип: ' + type);
  return { response: {} };
}

module.exports.handler = async function(event){
  const method = (event && event.httpMethod) || 'GET';

  if (method !== 'POST') {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: 'Платежи VK работают. Товаров в каталоге: ' + Object.keys(ITEMS).length,
      isBase64Encoded: false,
    };
  }

  let body = (event && event.body) || '';
  if (event && event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf-8');

  let params = {};
  try { params = Object.fromEntries(new URLSearchParams(body)); }
  catch (e) { console.error('не разобрал тело'); }

  let out;
  try { out = handlePayment(params, process.env); }
  catch (e) { console.error(e && e.stack || e); out = { error: { error_code: 1, error_msg: 'internal', critical: true } }; }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(out),
    isBase64Encoded: false,
  };
};

module.exports.handlePayment = handlePayment;
module.exports.ITEMS = ITEMS;
