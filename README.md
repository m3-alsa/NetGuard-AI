# NetGuard AI · مستودع الانطلاق
[حالة المشروع](docs/development/PROGRESS.md) · [تعليمات Codex](AGENTS.md) · [الفهرس](docs/index.md) · [خطة 25 يوماً](docs/traceability.md) · [العينة](tests/fixtures/demo.json)

افتح هذا المجلد نفسه في Codex. لبدء اليوم الأول أرسل «استأنف من PROGRESS.md ونفذ TASK-001 وفق التعليمات، واختبرها وحدّث السجل». هذه حزمة تجهيز حتى 18 ديسمبر 2026. ملفات التطبيق تبدأ غداً.

## إعداد جهاز آخر
استخدم Git وPython 3.12 وuv 0.14.0 وNode 26.8.1 وpnpm 12.6.0 وDocker بمحرك Linux وCompose. هذه إصدارات التحضير، واختبار بناء التطبيق يثبت خط الأساس النهائي. تحتاج أول عملية تنزيل للاتصال أو مخزن حزم مسبق. شغّل الأوامر من الجذر. عند فتح ZIP مستقل أنشئ مستودعاً محلياً فقط إذا لم يكن المجلد نسخة Git.
```powershell
python scripts/check_ready.py
uv sync --directory backend --locked
pnpm.cmd --dir frontend install --frozen-lockfile --ignore-scripts
backend/.venv/Scripts/python.exe scripts/check_db.py
```
على جهاز التحضير يمكن استبدال uv بالمسار ../.ng-prep/uv/bin/uv.exe. في Linux استخدم pnpm وbackend/.venv/bin/python. يفحص check_db قاعدة مؤقتة على منفذ محلي عشوائي ويغلقها. لا تخلط ملفات Compose الخاصة بالاختبار والتطوير.
## قاعدة التطوير
انسخ .env.example إلى .env عند عدم وجوده، واضبط كلمة مرور محلية فريدة دون رفعها. يبدأ الأمر التالي خدمة db فقط ويربطها على 127.0.0.1:55432. تحفظ البيانات في وحدة تخزين التطوير.
```sh
docker compose -f compose.yaml -f compose.dev.yaml up -d --wait db
docker compose -f compose.yaml -f compose.dev.yaml down
```
استعمل اسم مشروع مختلفاً لكل بيئة. يمنع استخدام بيانات حقيقية. أوامر تشغيل الواجهة والخادم والعامل تأتي مع TASK-001. لا تشغّل نموذج HTML المجمد كبديل عن التطبيق.
