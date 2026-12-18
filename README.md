# NetGuard AI · بيئة التطوير المحلية

[حالة المشروع](docs/development/PROGRESS.md) · [تعليمات Codex](AGENTS.md) · [المواصفات](docs/index.md) · [التتبع](docs/traceability.md) · [العينة](tests/fixtures/demo.json)

## تشغيل TASK-001

استخدم Docker بمحرك Linux وCompose من جذر المستودع. عند غياب .env فقط انسخ .env.example إليه واضبط POSTGRES_PASSWORD بقيمة محلية فريدة قبل أول تشغيل. لا ترفع .env إلى Git. تجنب تغيير بيانات الدخول لوحدة تخزين مهيأة. يتطلب البناء الأول اتصالاً لتنزيل الصور والتبعيات.

```sh
docker compose -f compose.yaml -f compose.dev.yaml up -d --build --wait
```

افتح [لوحة الخدمات](http://127.0.0.1:5173) واضغط **Run check**. تطلب الواجهة من Flask حفظ فحص حسابي واحد في PostgreSQL. يستخرج العامل النتيجة 42 ويثبتها في المعاملة نفسها. وسّع صفاً لرؤية معرّف الطلب والنتيجة. تعرض الصفحة آخر عشر عمليات وتتحقق من الحالة كل ست ثوان. بعد عشر ثوان بلا نبض يعرض الخادم غياب العامل. هذه واجهة تطوير محلية بلا حسابات. لا تعرض المنافذ على الشبكة.

|الخدمة|العنوان أو السلوك|
|---|---|
|React وVite|127.0.0.1:5173 ويمرر /api إلى Flask|
|Flask|127.0.0.1:5050، الحالة GET /api/v1/health وإضافة الفحص POST /api/v1/checks بجسم JSON يضم id من نوع UUID فقط|
|PostgreSQL 18|127.0.0.1:55432، تحفظ بيانات التطوير في devdata|
|العامل|حزمة Python مشتركة بلا منفذ إضافي|

عند إرسال المعرّف ذاته تعود 202 إذا كان السجل قيد الانتظار و200 بعد اكتماله. يحفظ الاختبار أثراً واحداً في قاعدة البيانات. هذه الخاصية تخص الفحص الحسابي المحلي فقط. يعيد الخادم 503 عند تعذر الاتصال بقاعدة البيانات. لا تستخدم هذا الخادم التطويري للنشر.

أعد أمر البناء أعلاه بعد تعديل المصدر. للإيقاف مع الاحتفاظ ببيانات التطوير استخدم الأمر التالي.

```sh
docker compose -f compose.yaml -f compose.dev.yaml down
```

## فحوص المطور على Windows

بيئة التحقق Python 3.12 وuv 0.14.0 وNode 26.8.1 وpnpm 12.6.0. يمكن استخدام ../.ng-prep/uv/bin/uv.exe على جهاز التحضير. في Linux استبدل pnpm.cmd بـ pnpm ومسار مفسر البيئة بـ backend/.venv/bin/python.

```powershell
python scripts/check_ready.py
uv sync --directory backend --locked
pnpm.cmd --dir frontend install --frozen-lockfile --ignore-scripts
pnpm.cmd --dir frontend test
pnpm.cmd --dir frontend build
backend/.venv/Scripts/ruff.exe check backend/netguard backend/tests scripts/check_db.py scripts/check_stack.py
backend/.venv/Scripts/python.exe scripts/check_db.py
python scripts/check_stack.py
```

ينشئ check_db قاعدة مؤقتة منفصلة ويفحصها ويجري pytest ثم يغلقها. لا تجمع تكويني التطوير والاختبار. يتطلب check_stack تشغيل خدمات التطوير ويكرر الطلب نفسه. أعد تشغيل الخدمات ثم استخدم python scripts/check_stack.py --existing UUID بالمعرف المطبوع ما دام ضمن آخر عشرة. لا يحذف الاختبار سجلات التطوير.

اختبار المتصفح الاختياري يتطلب Edge وplaywright-core 1.66.0 في مسار وحدات Node. على جهاز التحضير فقط يمكن استخدام المسار التالي. في جهاز آخر عيّن NODE_PATH إلى مجلد node_modules الذي يحتوي أداة الاختبار.

```powershell
$env:NODE_PATH=(Resolve-Path ../.ng69/node_modules).Path
node tests/e2e/foundation.cjs
```

[نتائج التحقق](docs/development/TASK-001.md) · [المكونات المحلية وتراخيصها](docs/third-party.md)
