# Antigravity UI Visual Critic (Visual Quality Gate)

Автоматический визуальный аудит UI для **Antigravity**: после правок интерфейса агент снимает скриншот, строит карту внимания (`saliency_cli.mjs`) и проверяет его через изолированного субагента-критика (`ui-visual-critic-subagent`) до вердикта `PASS` (до 3 итераций).

> [!NOTE]
> **Попробовать вручную без установки:** откройте [браузерный анализатор карты внимания](https://sparkle-app.github.io/antigravity-ui-visual-critic/) (или скачайте [`src/tools/saliency.html`](src/tools/saliency.html)) — все расчёты идут на 100% локально в браузере, скриншоты никуда не отправляются.

## Примеры работы (До → После)

<p align="center">
  <img src="assets/examples/01_modal_before.png" width="45%" alt="До" />
  &nbsp;&nbsp;<b>→</b>&nbsp;&nbsp;
  <img src="assets/examples/01_modal_after.png" width="45%" alt="После" />
</p>
<p align="center">
  <img src="assets/examples/02_help_before.png" width="45%" alt="До" />
  &nbsp;&nbsp;<b>→</b>&nbsp;&nbsp;
  <img src="assets/examples/02_help_after.png" width="45%" alt="После" />
</p>
<p align="center">
  <img src="assets/examples/03_dashboard_before.png" width="45%" alt="До" />
  &nbsp;&nbsp;<b>→</b>&nbsp;&nbsp;
  <img src="assets/examples/03_dashboard_after.png" width="45%" alt="После" />
</p>

### Честные ограничения

* **Изоляция контекста:** критик видит только скриншот и карту внимания (без ТЗ), поэтому иногда спорит с уже утверждёнными продуктовыми компромиссами (например, с плотной шапкой).
* **Ложные срабатывания на тонком контрасте:** на малоконтрастных белых активных кнопках модель может неверно определить выбранный режим.
* **Перегруженные экраны:** на дашбордах с 10+ виджетами оценка может упираться в `6.5–7.2` без формального `PASS`, даже когда реальные баги уже исправлены — поэтому цикл жёстко ограничен **3 итерациями**, а финальное решение остаётся за человеком.

> 📊 **Сравнительный эксперимент:** [Визуальный критик vs готовые дизайн-системы (`DESIGN.md`) vs гибрид](docs/visual-critic-vs-design-system-benchmark.md) — слепой бенчмарк на лендинге и плотном аналитическом дашборде со скриншотами, баллами и честным разбором расхождений между метриками критика и вкусом человека.

## Состав пакета

| Файл | Назначение |
| :--- | :--- |
| `src/agents/ui-visual-critic-subagent.md` | Независимый субагент-критик UI/UX (оценка по 5 осям, пороги карты внимания, вердикт-гейт `PASS` / `NEEDS_FIXES`) |
| `src/rules/ui-visual-critic-subagent-rule.md` | Глобальное правило `trigger: always_on`, автоматизирующее цикл проверки без ручных напоминаний |
| `src/tools/saliency_cli.mjs` | Автономный локальный Node.js CLI-анализатор карты внимания (0 внешних зависимостей, работает в терминале без `file://` и серверов; используется агентом автоматически) |
| `src/tools/saliency.html` | Интерактивный локальный браузерный анализатор на Canvas (100% локально в браузере, для ручной визуальной проверки скриншотов) |

> **Требования:** для автоматического расчёта карты внимания в CLI требуется **Node.js 18+** (внешние npm-пакеты не нужны). Если Node.js недоступен, агент автоматически перейдёт к аудиту только по `screenshot.png`.

---

## Быстрая установка и обновление

Повторный запуск команды установки автоматически обновляет все 4 файла до последней версии.

### Windows (PowerShell)

**Глобально (для всех проектов):**
```powershell
irm https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/install.ps1 | iex
```

**Локально (только в текущий проект, папка `.agent/`):**
```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/install.ps1))) -Local
```

### macOS / Linux (Bash)

**Глобально (для всех проектов):**
```bash
curl -fsSL https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/install.sh | bash
```

**Локально (только в текущий проект, папка `.agent/`):**
```bash
curl -fsSL https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/install.sh | bash -s -- --local
```

---

## Удаление

Скрипт удаляет строго 4 файла этого пакета и не затрагивает остальные ваши правила и агенты.

### Windows (PowerShell)

```powershell
# Глобально
irm https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/uninstall.ps1 | iex

# Локально из текущего проекта (.agent/)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/uninstall.ps1))) -Local
```

### macOS / Linux (Bash)

```bash
# Глобально
curl -fsSL https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/uninstall.sh | bash

# Локально из текущего проекта (.agent/)
curl -fsSL https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/uninstall.sh | bash -s -- --local
```

---

## Куда устанавливаются файлы

* **Глобально:**
  * Субагент: `~/.gemini/config/agents/ui-visual-critic-subagent.md`
  * Правило: `~/.gemini/config/rules/ui-visual-critic-subagent-rule.md`
  * CLI-анализатор: `~/.gemini/antigravity/tools/saliency_cli.mjs`
  * HTML-анализатор (для ручной проверки): `~/.gemini/antigravity/tools/saliency.html`
* **Локально (`-Local` / `--local`):**
  * `.agent/agents/ui-visual-critic-subagent.md`
  * `.agent/rules/ui-visual-critic-subagent-rule.md`
  * `.agent/tools/saliency_cli.mjs`
  * `.agent/tools/saliency.html`

> Скрипт установки автоматически подставляет корректный путь к локальному `saliency_cli.mjs` в файл правила вместо плейсхолдера `{{SALIENCY_CLI_PATH}}`.

## Ручной запуск анализаторов

* **Онлайн без установки (GitHub Pages):** откройте [браузерный анализатор](https://sparkle-app.github.io/antigravity-ui-visual-critic/) и перетащите скриншот PNG/JPEG или вставьте из буфера (`Ctrl+V`).
* **Локально в браузере:** откройте установленный `saliency.html` двойным кликом.
* **В терминале (CLI):**
  ```bash
  node ~/.gemini/antigravity/tools/saliency_cli.mjs screenshot.png saliency_overlay.png
  ```

## Проверка после установки

1. В Antigravity откройте **Customizations → Installed → Rules** — должно появиться правило `ui-visual-critic-subagent-rule` с пометкой `Global` (или `Workspace` при локальной установке).
2. Проверьте список кастомных агентов (**Customizations** или `/agents`) — в нём должен появиться `ui-visual-critic-subagent`.
3. Для полностью автономного цикла переведите запуск субагентов и действия встроенного браузера в режим **Always Proceed**.
