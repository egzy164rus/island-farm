/* ============================================================
   YANDEX CLOUD FUNCTION · платежи VK · v88
   ------------------------------------------------------------
   Это тот же сервер платежей, но в формате облачной функции
   Яндекса. Отличия от обычного Node-сервера:

     1) Нет своего HTTP-сервера. Платформа вызывает handler().
     2) Тело запроса приходит в event.body, а не в потоке.
     3) Ответ возвращается объектом {statusCode, headers, body}.
     4) Файловая система только для чтения (кроме /tmp).

   Плюсы для нас:
     • Публичный HTTPS-адрес выдаётся сразу, домен не нужен
     • Бесплатно: 1 млн вызовов и 10 ГБ×час в месяц
     • Нечему падать: нет сервера, который надо обновлять

   НАСТРОЙКА
     1. Создать функцию, среда Node.js 18+
     2. Точка входа: index.handler
     3. Переменные окружения: VK_APP_SECRET, VK_APP_ID
     4. Сделать функцию публичной (иначе VK не достучится)
     5. Адрес вида https://functions.yandexcloud.net/<id>
        вписать в настройки приложения VK → Платежи
   ============================================================ */

'use strict';

const crypto = require('crypto');

/* ---------- КАТАЛОГ (цены в голосах VK) ---------- */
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

/* Картинка товара в окне оплаты VK (рекомендуемый размер 75×75) */
const PHOTO_URL = 'https://egzy164rus.github.io/island-farm/vk-assets/item-75.png';

/* ---------- ПОДПИСЬ ----------
   VK подписывает запрос: md5(отсортированные «ключ=значение» + секрет).
   Без проверки любой пришлёт «я купил всё». */
function verifySign(params, secret){
  const { sign, ...rest } = params;
  if (!sign) return false;
  const sorted = Object.keys(rest).sort().map(k => `${k}=${rest[k]}`).join('');
  const hash = crypto.createHash('md5').update(sorted + secret).digest('hex');
  /* Сравнение постоянного времени — чтобы подпись нельзя было подобрать по таймингу */
  try {
    return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(String(sign)));
  } catch(e){
    return hash === sign;
  }
}

/* ---------- ОСНОВНАЯ ЛОГИКА ----------
   Чистая функция: принимает параметры VK, возвращает ответ.
   Вынесена отдельно, чтобы её можно было протестировать без облака. */
function handlePayment(params, env){
  const SECRET = (env && env.VK_APP_SECRET) || '';
  const APP_ID = (env && env.VK_APP_ID) || '';

  if (!SECRET){
    console.error('VK_APP_SECRET не задан в переменных окружения функции');
    return { error: { error_code: 1, error_msg: 'not configured', critical: true } };
  }

  if (!verifySign(params, SECRET)){
    console.error('подпись неверна — запрос отклонён');
    return { error: { error_code: 10, error_msg: 'invalid sign', critical: true } };
  }

  const { notification_type, user_id, item, order_id, status, app_id } = params;

  if (APP_ID && String(app_id) !== String(APP_ID)){
    console.error('чужое приложение:', app_id);
    return { error: { error_code: 4, error_msg: 'wrong app', critical: true } };
  }

  /* КРИТИЧНО: пока приложение не прошло модерацию, VK шлёт уведомления
     с суффиксом _test: get_item_test / order_status_change_test.
     Без этого окно оплаты падало с ошибкой 410 и «Оплата не прошла». */
  const nt = String(notification_type || '');
  const kind = nt.replace(/_test$/, '');
  const isTest = nt !== kind;

  if (isTest) console.log('ТЕСТОВЫЙ режим (приложение не прошло модерацию)');

  /* Шаг 2 схемы VK: игрок открыл окно оплаты — отдаём название и цену.
     ВАЖНО: полный ответ по спецификации VK содержит item_id, photo_url и
     expiration. Без expiration платформа кэширует ответ на 3600 секунд —
     и после любого сбоя игрок час видел старое ошибочное состояние. */
  if (kind === 'get_item'){
    const it = ITEMS[item];
    if (!it){
      console.error('неизвестный товар:', item);
      return { error: { error_code: 20, error_msg: 'unknown item', critical: true } };
    }
    console.log(`get_item: ${item} → ${it.price} голосов (${isTest ? 'тест' : 'боевой'})`);
    return { response: {
      item_id: item,                 /* идентификатор товара в приложении */
      title: it.title,
      price: it.price,
      photo_url: PHOTO_URL,
      expiration: 0,                 /* 0 = не кэшировать: цены и режим меняются */
    } };
  }

  /* Шаг 4: оплата прошла либо отменена */
  if (kind === 'order_status_change'){
    /* VK присылает status='chargeable' (а не '1'). Принимаем оба варианта
       и старые числовые значения — формат менялся между версиями API. */
    const st = String(status || '').toLowerCase();
    if (st === 'chargeable' || st === '1' || st === 'success'){
      /* Товар выдаёт клиент сразу после закрытия окна оплаты.
         Здесь фиксируем факт оплаты в логах функции — этого достаточно,
         чтобы разобрать любой спор с пользователем. */
      console.log(`${isTest ? 'ОПЛАЧЕНО (тест)' : 'ОПЛАЧЕНО'}: user=${user_id} item=${item} order=${order_id}`);
      return { response: { order_id: order_id, app_order_id: order_id } };
    }
    console.log(`ОТМЕНЕНО: user=${user_id} item=${item} order=${order_id} status=${status}`);
    return { response: { order_id: order_id, app_order_id: order_id } };
  }

  /* Неизвестный тип — не роняем VK, отвечаем пустым успехом */
  console.log('неизвестный notification_type:', notification_type, '(распознано как:', kind + ')');
  return { response: {} };
}

/* ---------- ТОЧКА ВХОДА ДЛЯ YANDEX CLOUD ---------- */
module.exports.handler = async function(event, context){
  const method = (event && event.httpMethod) || 'GET';

  /* Проверка живости: открыть адрес в браузере */
  if (method !== 'POST'){
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: 'Платежи VK работают. Товаров в каталоге: ' + Object.keys(ITEMS).length,
      isBase64Encoded: false,
    };
  }

  /* Тело приходит строкой, иногда в base64 */
  let body = (event && event.body) || '';
  if (event && event.isBase64Encoded){
    body = Buffer.from(body, 'base64').toString('utf-8');
  }

  let params = {};
  try {
    params = Object.fromEntries(new URLSearchParams(body));
  } catch(e){
    console.error('не разобрал тело запроса');
  }

  let out;
  try {
    out = handlePayment(params, process.env);
  } catch(e){
    console.error('исключение:', e && e.stack || e);
    out = { error: { error_code: 1, error_msg: 'internal', critical: true } };
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(out),
    isBase64Encoded: false,
  };
};

/* Экспорт для локальных тестов */
module.exports.handlePayment = handlePayment;
module.exports.verifySign = verifySign;
module.exports.ITEMS = ITEMS;
