# موارد العرض المحلية
نسخنا ملفات العرض الآتية من حزم النموذج المحلي دون الاعتماد على CDN. تبقى إصدارات مكتبات التطبيق في ملفّي القفل.

|المصدر|الاستخدام|الإشعار|
|---|---|---|
|@fontsource-variable/inter 5.3.2|خط الواجهة اللاتيني المتغير|[OFL](../frontend/public/assets/inter-LICENSE.txt)|
|@fontsource-variable/jetbrains-mono 5.3.1|الوقت والمعرفات|[OFL](../frontend/public/assets/jetbrains-mono-LICENSE.txt)|
|lucide-static 1.94.0|أيقونات SVG|[ترخيص Lucide](../frontend/public/assets/lucide-LICENSE.txt)|

## أدوات بروفة TASK-007

يُجهّز [Qwen2.5-0.5B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) و[llama.cpp](https://github.com/ggml-org/llama.cpp) محلياً خارج المستودع. البصمتان مثبتتان في [برنامج البروفة](../scripts/check_model.py) وتفاصيل التشغيل في [TASK-007](development/TASK-007.md).

## إنشاء Word في TASK-009

تستخدم الحزمة الخلفية python-docx 1.2.0 لإنشاء المستند وPillow 13.0.0 لتجهيز شعار PNG ورسم العلاقات المثبتة. يحدّد backend/uv.lock الإصدارات والبصمات بما فيها lxml وtyping-extensions. لا يحتاج الخادم إلى تثبيت Microsoft Word أو تشغيله لإنشاء المستند.

## تكامل TASK-011

تستخدم خدمة Flask مكتبة simple-websocket 1.1.0 مع wsproto 1.3.2 وh11 0.16.0 لقناة التحديث المحلية، ومكتبة psutil 7.2.2 لقياس الموارد. يثبت backend/uv.lock الإصدارات والبصمات. تستخدم بروفة الاستعادة أدوات PostgreSQL المرفقة بحاوية الاختبار.


## استعادة الاتصال وفترات الإسناد

راجعت الدالة `isOfflineMode` في `reference-review/netguard-ai-redesign-frontend2/client/src/App.tsx` بتاريخ 20 ديسمبر 2026. يعرّف `package.json` الإصدار 1.0.0 والترخيص MIT. بصمة SHA-256 للملف المرجعي هي `c19146cb138f19717c59b67399e813cb58e3ec28c7945165316b0c2dbf38b312`.

استفادت الواجهة من فصل حالة الاتصال عن التنقل داخل التطبيق. نُفّذ التعامل مع حدثي الاتصال والانقطاع بصورة مستقلة في `main.tsx` و`Notifications.tsx` و`TaskMonitor.tsx`. يُعلّق اتخاذ القرار فور إبلاغ المتصفح بانقطاع الاتصال وتستمر محاولة الوصول إلى الخادم المحلي حتى في جهاز بلا إنترنت. تتحكم استجابة الخادم وفترة الإسناد في استئناف العمل. لم تُنقل شيفرة الدخول التجريبي أو تخزين الجلسة أو أي ملفات مرجعية.
