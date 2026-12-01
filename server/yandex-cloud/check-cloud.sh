#!/usr/bin/env bash
# Проверка готовности Yandex Cloud перед настройкой
# Запуск:  bash check-cloud.sh
# Нужен установленный yc (Yandex Cloud CLI) и авторизация: yc init

set -u
ok=0; bad=0
say()  { printf "  %s\n" "$1"; }
pass() { printf "[ OK ]  %s\n" "$1"; ok=$((ok+1)); }
fail() { printf "[ -- ]  %s\n" "$1"; bad=$((bad+1)); }

echo
echo "=== 1. Утилита yc ==="
if command -v yc >/dev/null 2>&1; then
  pass "yc установлен: $(yc version 2>/dev/null | head -1)"
else
  fail "yc не найден"
  say "Установка: curl -sSL https://storage.yandexcloud.net/yandexcloud-yc/install.sh | bash"
  say "Либо работай через веб-консоль — она удобнее, если ты новичок."
fi

echo
echo "=== 2. Авторизация и облако ==="
if command -v yc >/dev/null 2>&1; then
  if yc config list >/dev/null 2>&1; then
    pass "авторизация есть"
    CLOUD=$(yc config get cloud-id 2>/dev/null)
    FOLDER=$(yc config get folder-id 2>/dev/null)
    [ -n "${CLOUD:-}" ] && pass "cloud-id: $CLOUD" || fail "cloud-id не задан (yc init)"
    [ -n "${FOLDER:-}" ] && pass "folder-id: $FOLDER" || fail "folder-id не задан (yc init)"
  else
    fail "не авторизован — выполни: yc init"
  fi
fi

echo
echo "=== 3. Что понадобится создать ==="
cat <<'TXT'
  1. Каталог (folder)         — обычно уже есть после yc init
  2. Функцию Cloud Functions  — для приёма платежей VK
  3. Переменные окружения     — VK_APP_SECRET и VK_APP_ID
  4. Публичный доступ         — иначе VK не достучится до функции
TXT

echo
echo "=== 4. Схема (для справки) ==="
cat <<'TXT'

  Игрок (ВК)
      |
      |  клик «купить»
      v
  VK  -----------------_POST get_item / order_status_change_---------------->  Cloud Function
      <--------------- ответ: { title, price } или { order_id } ------------   (этот код)

  Игра (Object Storage или GitHub Pages) — отдаётся по HTTPS, домен не обязателен.

  Что даёт бесплатный тариф в месяц:
    1 000 000 вызовов функции  (нам нужно ~ десятки)
    10 ГБ×час выполнения
    1 ГБ в Object Storage, 100 ГБ трафика

  Для нашей игры этого хватит с колоссальным запасом.
TXT

echo
echo "=== Итог ==="
echo "  пройдено проверок: $ok"
echo "  требуют внимания:  $bad"
echo
if [ "$bad" -eq 0 ]; then
  echo "  Всё готово — можно создавать функцию."
else
  echo "  Сначала разберись с пунктами выше."
fi
echo
