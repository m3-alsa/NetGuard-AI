# NetGuard AI — مرجع البدء ومراجعة الجاهزية A7.16–A12
اعتمد القائد أ للقرارات الثمانية من A7.15 إلى A12 بتاريخ 18 ديسمبر 2026. سقف التنفيذ 19 ديسمبر 2026 حتى 12 يناير 2027 شاملاً. [جدول المهام](traceability.md) و[اختبارات القبول](specification/NetGuard-A7.15-AR.md). هذا فهرس تنفيذي للقرارات التفصيلية المرتبطة ولا ينسخها.
[حالة التنفيذ الحالية](development/PROGRESS.md) · [برمبت هدف المشروع](development/PROJECT-GOAL.md) · [الأساس](development/TASK-001.md) · [الحسابات والأدوار](development/TASK-002.md) · [العملاء والتكليف](development/TASK-003.md) · [مساحة المحلل](development/TASK-004.md) · [الأدلة والمدخلات](development/TASK-005.md) · [الأصول والتوحيد](development/TASK-006.md) · [المعرفة والتحليل](development/TASK-007.md) · [المسودات والإرجاع](development/TASK-008.md) · [المراجعة والتقرير](development/TASK-009.md) · [التسليم والإغلاق والأرشيف](development/TASK-010.md) · [التكامل النهائي](development/TASK-011.md) · [حصيلة 20 ديسمبر](development/TASK-011.md#حصيلة-20-ديسمبر-2026) · [مرحلة تصحيح الواجهات](development/WORKSPACE-REVIEW.md) · [مطابقة التنفيذ للمواصفات](development/SPEC-AUDIT.md) · [النسخ والاستعادة والقاموس](development/TASK-011.md#النسخ-والاستعادة)

## ابدأ بالمراجع السارية
- [تدقيق التدرج ونقاط المطابقة](decisions.md) · [حدود الوحدات](A2.md) · [خريطة الملكية الأولية](ownership.csv)
- [إعداد المهمة المعتمد](specification/ANL-05-AR.md) · [قرارات التفاعل](specification/ANL-05-04-AR.md) · [حدود التفويض](specification/ANL-05-04-Nmap-AR.md)
- الأنماط المرجعية ليست متطلبات. [مقارنة الواجهات](specification/NetGuard-UI-References-AR.md) · [مراجعة Zenmap](specification/NetGuard-Zenmap-Review-AR.md) · [مخطط القاموس](specification/NetGuard-A4.5.drawio)

## A7.16 وA8 — التوافق
تقدّم تصحيحات القائد ثم قرارات A الأحدث على 1.2. يظل A6.9 للتصميم فقط. لا تتحول مسارات A5 المقترحة إلى عقود مستقرة قبل اختبارها. يحكم A6.5.8 الاستثناء ب للبند الأول. وكيل تطوير واحد والعامل الخلفي والنموذج المحلي ثلاثة أدوار منفصلة. التحقق من التوافق هنا موجه للمسار الرئيسي ولا يغطي كل حقل ومخطط.
## A9 — الأولوية
Must هو المسار في الجدول مع سلامة الأدلة والصلاحيات والتدقيق والاختبارات في كل ميزة. Should تحسينات العرض والتصفية. Could تنويع بيانات العرض. Future أي توسع جديد. لا تلغى قرارات A السابقة. كل بند لا تثبته اختبارات الإصدار يظل مفتوحاً. بيانات الاختبار والمدخلات المحفوظة لا تثبت تكامل أدوات خارجية. لا يتضمن الجدول بناء تشغيل فحص شبكي فعلي أو إعداداته. يجب إظهار ذلك في العرض وتقييم أثره على أهداف التخرج.
## A11 — توزيع العمل المقترح
القائد للأولويات والدمج، والثاني لتجربة الواجهة، والثالث لعقود البيانات، والرابع لسلامة الأدلة والاختبارات، والخامس للمعرفة والنموذج، والسادس للتقارير والتوثيق والبروفة. يتولى القائد وحده مراجعة تغييرات Codex وفق [تصحيح 20 ديسمبر](decisions.md#تصحيح-20-ديسمبر-2026). تبدأ تجربة ملاءمة النموذج والذاكرة على جهاز العرض في اليوم الأول بالتوازي وتجربة إخراج مستند صغير قبل اليوم الخامس. في اليوم العاشر تراجع الفجوات وفي اليوم 22 تتوقف الإضافات.
## A12 — بطاقة اليوم الأول TASK-001
1. تم تجهيز المستودع المستقل. راجع Git ولا تنقل أسراراً أو مجلدات مرجعية. راجع تعليمات A7.11 وفهرساً وسجل تتبع من الجدول ونقطة استئناف. اربط النسخ المعتمدة ومساراتها.
2. تحقق من إصدارات التشغيل وأقفال uv وpnpm. أداة uv المعزولة على جهاز التحضير في .ng-prep/uv/bin/uv.exe خارج المستودع الجديد. ثبّت الإصدارات بعد نجاح البناء.
3. جهّز Compose وقاعدة اختبار مستقلة، وشغّل واجهة React وخادم Flask وعاملاً يشترك معه في الحزمة. اختبر حفظ واسترجاع سجل تجريبي وعمل العامل على مهمة داخلية بسيطة مرة واحدة.
4. أعد التشغيل وتحقق من الاستمرارية وعزل بيانات الاختبار وبناء الواجهة دون تغيير القفلين. سجل النتائج والعوائق في PROGRESS.md. لا تعلن اكتمال المهمة قبل المراجعة.
5. في جلسة جديدة تحقق من إمكانية تحديد المهمة التالية دون المحادثة. لا تنتظر اليوم 23 لاختبار التشغيل دون شبكة.
## A10 — فهرس المواصفات الحاكمة
- [NetGuard AI — دليل التطوير بوكيل واحد](specification/NetGuard-A1-Guide-AR.md)
- [A2 — المعمارية](specification/NetGuard-Architecture-A2.html)
- [NetGuard AI — سجل قرارات A3 — سلامة الأدلة وإعادة المعالجة](specification/NetGuard-A3-Decisions-AR.md)
- [NetGuard AI — مراجعة نموذج البيانات، قرارات A4.1 إلى A4.8 ومراجعة بقية الكيانات](specification/NetGuard-A4-Review-AR.md)
- [NetGuard AI · A4.8 — قاموس الحقول المقترح](specification/NetGuard-A4.8-Fields-AR.md)
- [NetGuard AI — عقود الاتصال الداخلية A5](specification/NetGuard-A5-Contracts-AR.md)
- [رحلة المحلل الأساسية • ANL-04 وANL-05 وANL-06](specification/NetGuard-Analyst-Journey-approved-AR.md)
- [NetGuard AI • A6.1](specification/NetGuard-A6.1-AR.md)
- [NetGuard AI — A6.2 | الهيكل العام والتنقل](specification/NetGuard-A6.2-AR.md)
- [NetGuard AI — A6.3 | تسجيل الدخول ولوحات الأدوار](specification/NetGuard-A6.3-AR.md)
- [NetGuard AI — A6.4.1 | إدارة الموظفين والحسابات](specification/NetGuard-A6.4.1-AR.md)
- [NetGuard AI — A6.4.2 | إدارة العملاء والتعاقدات](specification/NetGuard-A6.4.2-AR.md)
- [NetGuard AI — A6.4.3 | التكليف والإسناد والتفويض](specification/NetGuard-A6.4.3-AR.md)
- [NetGuard AI — A6.4.4 | إدارة المكونات والإعدادات](specification/NetGuard-A6.4.4-AR.md)
- [NetGuard AI — A6.4.5 | إدارة القاموس وقاعدة المعرفة](specification/NetGuard-A6.4.5-AR.md)
- [NetGuard AI — A6.4.6 | التقارير والتسليم والأرشيف](specification/NetGuard-A6.4.6-AR.md)
- [NetGuard AI — A6.4.7 | التخزين والنسخ الاحتياطي والاستعادة](specification/NetGuard-A6.4.7-AR.md)
- [NetGuard AI — A6.4.8 | سجلات التدقيق ومراقبة النظام](specification/NetGuard-A6.4.8-AR.md)
- [A6.5.1 — لوحة المحلل وتكليفاتي](specification/NetGuard-A6.5.1-AR.md)
- [A6.5.10 — الملاحظات والتصحيحات وإعادة التسليم](specification/NetGuard-A6.5.10-AR.md)
- [A6.5.2 — مساحة عمل التكليف](specification/NetGuard-A6.5.2-AR.md)
- [A6.5.3 — إدارة الأدلة والمدخلات](specification/NetGuard-A6.5.3-AR.md)
- [A6.5.4 — متابعة العمليات](specification/NetGuard-A6.5.4-AR.md)
- [A6.5.5 — الأصول والخدمات والخريطة](specification/NetGuard-A6.5.5-AR.md)
- [A6.5.6 — النتائج والثغرات](specification/NetGuard-A6.5.6-AR.md)
- [A6.5.7 — التوحيد والتحقق](specification/NetGuard-A6.5.7-AR.md)
- [A6.5.8 — التحليل والتوصيات الذكية](specification/NetGuard-A6.5.8-AR.md)
- [A6.5.9 — إعداد المسودة الشاملة ومعاينتها وتسليمها للمراجع](specification/NetGuard-A6.5.9-AR.md)
- [A6.6 — واجهات المراجع](specification/NetGuard-A6.6-AR.md)
- [A6.7 — عرض الأدلة والنتائج الموحدة وخريطة الأصول](specification/NetGuard-A6.7-AR.md)
- [A6.8 — الإعدادات والإشعارات وإدارة API](specification/NetGuard-A6.8-AR.md)
- [تحديث تجربة المحلل A6.9](specification/NetGuard-A6.9-AR.md)
- [A7 — تنظيم المستودع واستراتيجية التطوير والاختبارات](specification/NetGuard-A7-AR.md)
- [A7.10 — استراتيجية التطوير باستخدام Codex](specification/NetGuard-A7.10-AR.md)
- [A7.11 — تعليمات الوكلاء وذاكرة المشروع واستئناف الجلسات](specification/NetGuard-A7.11-AR.md)
- [A7.12 — إدارة المواصفات والمهام وتتبع التقدم](specification/NetGuard-A7.12-AR.md)
- [A7.13 — بيئات التطوير والاختبار والتشغيل المحلي](specification/NetGuard-A7.13-AR.md)
- [A7.14 — إدارة التبعيات والإصدارات والاستفادة من المشاريع المرجعية](specification/NetGuard-A7.14-AR.md)
- [A7.15 — حزمة الاختبار والعرض المقترحة](specification/NetGuard-A7.15-AR.md)


[نقطة الاستئناف](development/PROGRESS.md) · [المخطط](specification/NetGuard-A4.8.mmd) · [المرجع البصري المجمد](specification/NetGuard-A6.9.html)

المراجع الموسومة بأرشيف التخطيط خارج هذه النسخة. تتقدم القرارات المعتمدة في هذا الفهرس على أي عبارة أقدم في الملفات التاريخية.
