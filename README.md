# NetGuard AI · بيئة التطوير المحلية

[حالة المشروع](docs/development/PROGRESS.md) · [تعليمات Codex](AGENTS.md) · [المواصفات](docs/index.md) · [التتبع](docs/traceability.md) · [العينة](tests/fixtures/demo.json)

[نسخ البيانات واستعادتها وإدارة القاموس](docs/development/TASK-011.md#النسخ-والاستعادة)

## تشغيل بيئة التطوير

استخدم Docker بمحرك Linux وCompose من جذر المستودع. عند غياب .env فقط انسخ .env.example إليه واضبط POSTGRES_PASSWORD بقيمة محلية فريدة قبل أول تشغيل. لا ترفع .env إلى Git. تجنب تغيير بيانات الدخول لوحدة تخزين مهيأة. يتطلب البناء الأول اتصالاً لتنزيل الصور والتبعيات.

```sh
docker compose -f compose.yaml -f compose.dev.yaml up -d --build --wait
```

افتح [NetGuard AI](http://127.0.0.1:5173) في Edge. إذا كانت القاعدة مهيأة فسجّل الدخول بالحساب الموجود. على جهاز التحضير فقط، انسخ كلمة المرور المؤقتة للمستخدم manager من PowerShell بحساب Windows نفسه. استخدمها للدخول ثم في Current password، واختر كلمة جديدة من 15 إلى 128 محرفاً. بعد حفظها امسح الحافظة وأي سجل محفوظ لها.

```powershell
(Import-Clixml .\secrets\manager.xml).GetNetworkCredential().Password | Set-Clipboard
```

ملف secrets/recovery.xml المنفصل يحوي رمز الاسترداد الأولي بنفس الصيغة. احفظه في مكان آمن خارج الجهاز. الملفان محليان ولا يتحدثان تلقائياً بعد تغيير القيم.

**على قاعدة جديدة فارغة فقط** ينشئ الأمر التالي أول مدير ويعرض كلمة مؤقتة ورمز استرداد مرة واحدة. احفظهما بأمان. لا تشارك المخرجات.

```sh
docker compose -f compose.yaml -f compose.dev.yaml exec api python -m netguard.access init
```

عند فقدان كلمة مرور المدير الوحيد النشط، استبدل init بـ recover وأدخل رمز الاسترداد في الطرفية الخاصة. احفظ الرمز البديل فوراً. عند تعدد المديرين يتولى مدير آخر إعادة التعيين من Employees. راجع [سلوك الحسابات](docs/development/TASK-002.md).

لاختبار العامل من حساب مدير افتح **Service health** واضغط **Run check**. تطلب الواجهة من Flask حفظ فحص حسابي واحد في PostgreSQL. يستخرج العامل النتيجة 42 ويثبتها في المعاملة نفسها. وسّع صفاً لرؤية معرّف الطلب والنتيجة. تعرض الصفحة آخر عشر عمليات وتتحقق من الحالة كل ست ثوان. بعد عشر ثوان بلا نبض يعرض الخادم غياب العامل. يتطلب عرض الحالة وإضافة الفحص جلسة مدير بعد تغيير الكلمة المؤقتة. لا تعرض المنافذ على الشبكة.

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
backend/.venv/Scripts/ruff.exe check backend/netguard backend/tests scripts/check_db.py scripts/check_stack.py scripts/check_browser.py
backend/.venv/Scripts/python.exe scripts/check_db.py
python scripts/check_stack.py
```

ينشئ check_db قاعدة مؤقتة منفصلة ويفحصها ويجري pytest ثم يغلقها. لا تجمع تكويني التطوير والاختبار. يتطلب check_stack تشغيل خدمات التطوير وإدخال بيانات مدير غيّر كلمته المؤقتة. يحل دخوله محل جلسة المدير السابقة ويكرر الفحص ثم يسجل الخروج. أعد تشغيل الخدمات ثم استخدم python scripts/check_stack.py --existing UUID بالمعرف المطبوع ما دام ضمن آخر عشرة. لا يحذف الاختبار سجلات التطوير.

اختبار المتصفح الاختياري يتطلب Edge وplaywright-core 1.66.0 في مسار وحدات Node. على جهاز التحضير فقط يمكن استخدام المسار التالي. في جهاز آخر عيّن NODE_PATH إلى مجلد node_modules الذي يحتوي أداة الاختبار.

```powershell
$env:NODE_PATH=(Resolve-Path ../.ng69/node_modules).Path
python scripts/check_browser.py
```

يشغّل check_browser بيئة Docker مؤقتة بقاعدة مستقلة على ذاكرة مؤقتة وواجهة على 127.0.0.1:5183 ثم يوقفها. تُحفظ لقطات الاختبار في test-results خارج Git.

[اختبار الأساس](docs/development/TASK-001.md) · [اختبار الحسابات](docs/development/TASK-002.md) · [مراجعة التكليفات](docs/development/TASK-003.md) · [تجربة مهام المحلل](docs/development/TASK-004.md) · [مراجعة الأدلة](docs/development/TASK-005.md) · [مراجعة الأصول](docs/development/TASK-006.md) · [مراجعة المعرفة والتحليل](docs/development/TASK-007.md) · [مراجعة المسودات والإرجاع](docs/development/TASK-008.md) · [المراجعة وتقرير Word](docs/development/TASK-009.md) · [التسليم والإغلاق والأرشيف](docs/development/TASK-010.md) · [التكامل النهائي](docs/development/TASK-011.md) · [المكونات المحلية وتراخيصها](docs/third-party.md)


## وجهة أرشيف خارجية اختيارية

يعمل Local افتراضيًا داخل وحدة Docker مستقلة. لتفعيل External جهّز مجلدًا خاصًا موجودًا ومتاحًا للكتابة للمستخدم 10001 على وجهة التخزين المطلوبة. اضبط NG_ARCHIVE_DIR في بيئة الجهاز إلى مساره المطلق خارج المستودع، ثم أضف ملف الربط الاختياري عند تشغيل الخدمات. لا يُنشأ مسار مفقود تلقائيًا. تحقّق من ظهور الوجهة في Backups قبل اختيارها.

~~~sh
docker compose -f compose.yaml -f compose.dev.yaml -f compose.archive.yaml up --build --wait -d --no-deps api worker
~~~

النسخ غير مشفرة بحد ذاتها. تجنب المشاركة العامة ومزامنة الأرشيفات إلى خارج الجهاز. لا تستخدم إزالة وحدات التخزين في بيئة التطوير. تغيير وجهة الأرشيف لا ينقل النسخ السابقة.
