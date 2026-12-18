# NetGuard AI · A4.8 — قاموس الحقول المقترح

جميع الأوقات UTC. يشير PK إلى المفتاح الأساسي وFK إلى المرجع وUK إلى التفرد. تُقرأ القيود المركبة مع سجل القرارات. تعني قابلية الغياب أن القيمة قد تغيب في مرحلة من دورة الحياة.

## User

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
login|text|UK|لا|اسم الدخول
password_hash|text|—|لا|بصمة كلمة المرور
role|text|—|لا|الدور
active|boolean|—|لا|نشط
session_digest|text|—|نعم|بصمة الجلسة
session_expiry|timestamptz|—|نعم|انتهاء الجلسة

## Client

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
name|text|—|لا|الاسم
reference|text|UK|لا|مرجع العرض

## Engagement

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
client_id|uuid|FK|لا|Client.id
dictionary_version_id|uuid|FK|لا|DictionaryVersion.id
manager_id|uuid|FK|لا|User.id
code|text|UK|لا|الرمز
state|text|—|لا|الحالة
approved_at|timestamptz|—|نعم|الاعتماد
closed_at|timestamptz|—|نعم|الإغلاق

## Assignment

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
engagement_id|uuid|FK|لا|Engagement.id
user_id|uuid|FK|لا|User.id
role|text|—|لا|الدور
start_at|timestamptz|—|لا|بداية الإسناد
end_at|timestamptz|—|نعم|نهاية الإسناد
reason|text|—|نعم|السبب

## Scope

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
engagement_id|uuid|FK + UK|لا|Engagement.id
approver_id|uuid|FK|لا|User.id
approved_at|timestamptz|—|لا|الاعتماد

## ScopeEntry

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
scope_id|uuid|FK|لا|Scope.id
kind|text|—|لا|النوع
value|text|—|لا|القيمة

## AuditEvent

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
user_id|uuid|FK|نعم|User.id
engagement_id|uuid|FK|نعم|Engagement.id
actor_kind|text|—|لا|نوع الفاعل
event_type|text|—|لا|نوع الحدث
occurred_at|timestamptz|—|لا|حدوث الحدث
details|json|—|لا|تفاصيل الحدث

## Tool

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
name|text|UK|لا|الاسم
enabled|boolean|—|لا|متاح

## ScanProfile

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
tool_id|uuid|FK|لا|Tool.id
name|text|—|لا|الاسم
enabled|boolean|—|لا|متاح

## ProfileVersion

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
scan_profile_id|uuid|FK|لا|ScanProfile.id
revision|integer|—|لا|رقم الإصدار
published_at|timestamptz|—|لا|النشر

## Task

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
engagement_id|uuid|FK|لا|Engagement.id
creator_id|uuid|FK|لا|User.id
number|integer|—|لا|الرقم المحلي
title|text|—|لا|العنوان
description|text|—|نعم|الوصف
state|text|—|لا|الحالة

## Operation

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
task_id|uuid|FK|لا|Task.id
profile_version_id|uuid|FK|لا|ProfileVersion.id
position|integer|—|لا|الترتيب
state|text|—|لا|الحالة

## Attempt

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
operation_id|uuid|FK|لا|Operation.id
initiator_id|uuid|FK|لا|User.id
number|integer|—|لا|الرقم المحلي
started_at|timestamptz|—|لا|البدء
ended_at|timestamptz|—|نعم|الانتهاء
outcome|text|—|نعم|الحصيلة
error|text|—|نعم|الخطأ
reason|text|—|نعم|السبب
note|text|—|نعم|الملاحظة

## Evidence

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
attempt_id|uuid|FK|لا|Attempt.id
engagement_id|uuid|FK|لا|Engagement.id
serial|text|—|لا|رقم الحفظ
filename|text|—|لا|اسم الملف
digest|text|—|نعم|البصمة
raw_state|text|—|لا|حالة الأصل الخام
copy_state|text|—|لا|حالة نسخة العمل

## ProcessingRun

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
evidence_id|uuid|FK|لا|Evidence.id
dictionary_version_id|uuid|FK|لا|DictionaryVersion.id
state|text|—|لا|الحالة
started_at|timestamptz|—|لا|البدء
ended_at|timestamptz|—|نعم|الانتهاء
preview|json|—|نعم|المعاينة
approver_id|uuid|FK|نعم|User.id
applied_at|timestamptz|—|نعم|التطبيق

## ProcessingIssue

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
processing_run_id|uuid|FK|لا|ProcessingRun.id
location|text|—|لا|الموضع
reason|text|—|لا|السبب
resolved_at|timestamptz|—|نعم|الحسم

## Observation

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
processing_run_id|uuid|FK|لا|ProcessingRun.id
stable_key|text|—|لا|مفتاح الرصد المستقر
location|text|—|لا|الموضع
payload|json|—|لا|البيانات
asset_id|uuid|FK|نعم|Asset.id
service_id|uuid|FK|نعم|Service.id

## Asset

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
engagement_id|uuid|FK|لا|Engagement.id
label|text|—|لا|تسمية العرض
importance|text|—|لا|أهمية الأصل
reason|text|—|نعم|السبب
assessor_id|uuid|FK|نعم|User.id

## Service

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
asset_id|uuid|FK|لا|Asset.id
port|integer|—|لا|المنفذ
transport|text|—|لا|بروتوكول النقل
name|text|—|نعم|الاسم
version|text|—|نعم|الإصدار

## Finding

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
asset_id|uuid|FK|لا|Asset.id
service_id|uuid|FK|نعم|Service.id
definition_id|uuid|FK|لا|Definition.id
identity_key|text|—|لا|مفتاح الهوية
severity|text|—|نعم|الشدة
status|text|—|لا|الحالة

## FindingObservation

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
finding_id|uuid|FK|لا|Finding.id
observation_id|uuid|FK|لا|Observation.id

## FieldSource

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
observation_id|uuid|FK|لا|Observation.id
finding_id|uuid|FK|نعم|Finding.id
asset_id|uuid|FK|نعم|Asset.id
service_id|uuid|FK|نعم|Service.id
field_name|text|—|لا|اسم الحقل
value|text|—|لا|القيمة
quality|text|—|لا|جودة القيمة
comparison_key|text|—|لا|مفتاح المقارنة

## Resolution

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
engagement_id|uuid|FK|لا|Engagement.id
subject_key|text|—|لا|موضوع القرار
status|text|—|لا|الحالة
decider_id|uuid|FK|نعم|User.id
reason|text|—|نعم|السبب
previous_id|uuid|FK|نعم|Resolution.id

## Alternative

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
resolution_id|uuid|FK|لا|Resolution.id
field_source_id|uuid|FK|لا|FieldSource.id
selected|boolean|—|لا|مختار

## KnowledgeRecord

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
source|text|—|لا|المصدر
external_key|text|—|لا|المفتاح الخارجي
imported_at|timestamptz|—|لا|الاستيراد
payload|json|—|لا|البيانات

## VulnerabilityMatch

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
finding_id|uuid|FK|لا|Finding.id
knowledge_record_id|uuid|FK|لا|KnowledgeRecord.id
status|text|—|لا|الحالة
rationale|text|—|لا|التعليل
missing|text|—|نعم|المعلومات الناقصة
matched_values|json|—|لا|القيم المطابقة

## DictionaryVersion

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
revision|integer|UK|لا|رقم الإصدار
state|text|—|لا|الحالة
editor_id|uuid|FK|لا|User.id
published_at|timestamptz|—|نعم|النشر

## DictionaryEntry

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
dictionary_version_id|uuid|FK|لا|DictionaryVersion.id
definition_id|uuid|FK|نعم|Definition.id
source_key|text|—|لا|مفتاح المصدر
mapping|json|—|لا|التعيين

## Suggestion

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
dictionary_version_id|uuid|FK|لا|DictionaryVersion.id
normalized_key|text|—|لا|المفتاح المطبع
evidence_refs|json|—|لا|مراجع الأدلة
state|text|—|لا|الحالة

## Definition

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
code|text|UK|لا|الرمز
kind|text|—|لا|النوع
title|text|—|لا|العنوان

## PriorityDecision

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
finding_id|uuid|FK|لا|Finding.id
draft_finding_id|uuid|FK|نعم|DraftFinding.id
reviewer_id|uuid|FK|نعم|User.id
origin|text|—|لا|مصدر التقدير
severity|text|—|نعم|الشدة
priority|text|—|نعم|الأولوية
reason|text|—|نعم|السبب

## DraftVersion

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
engagement_id|uuid|FK|لا|Engagement.id
analyst_id|uuid|FK|لا|User.id
revision|integer|—|لا|رقم الإصدار
submitted_at|timestamptz|—|لا|التسليم

## DraftSnapshot

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
draft_version_id|uuid|FK + UK|لا|DraftVersion.id
frozen_data|json|—|لا|البيانات المثبتة
digest|text|—|لا|البصمة

## DraftFinding

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
draft_snapshot_id|uuid|FK|لا|DraftSnapshot.id
finding_id|uuid|FK|لا|Finding.id
frozen_data|json|—|لا|البيانات المثبتة

## ReviewDecision

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
draft_version_id|uuid|FK + UK|لا|DraftVersion.id
reviewer_id|uuid|FK|لا|User.id
decision|text|—|لا|القرار
reason|text|—|نعم|السبب
notes|json|—|نعم|ملاحظات النتائج
decided_at|timestamptz|—|لا|اتخاذ القرار
generated_at|timestamptz|—|نعم|التوليد

## Report

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
reference|text|UK|لا|مرجع العرض
engagement_id|uuid|FK + UK|لا|Engagement.id
working_text|text|—|نعم|نص التحرير
saved_at|timestamptz|—|نعم|الحفظ
editor_id|uuid|FK|نعم|User.id

## ReportVersion

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
report_id|uuid|FK + UK|لا|Report.id
review_decision_id|uuid|FK|لا|ReviewDecision.id
revision|integer|—|لا|رقم الإصدار
document|text|—|لا|مرجع المستند
digest|text|—|لا|البصمة
approved_at|timestamptz|—|لا|الاعتماد
approver_id|uuid|FK|لا|User.id

## ReportItem

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
report_version_id|uuid|FK|لا|ReportVersion.id
draft_finding_id|uuid|FK|نعم|DraftFinding.id
position|integer|—|لا|الترتيب
kind|text|—|لا|النوع
content|text|—|لا|المحتوى

## MapSnapshot

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
report_version_id|uuid|FK + UK|لا|ReportVersion.id
image_digest|text|—|لا|بصمة الصورة
embedded_ref|text|—|لا|موضع التضمين

## Recommendation

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
review_decision_id|uuid|FK|لا|ReviewDecision.id
position|integer|—|لا|الترتيب
content|text|—|لا|المحتوى

## BackgroundJob

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
engagement_id|uuid|FK|نعم|Engagement.id
requester_id|uuid|FK|نعم|User.id
kind|text|—|لا|النوع
state|text|—|لا|الحالة
queued_at|timestamptz|—|لا|دخول الطابور
finished_at|timestamptz|—|نعم|الانتهاء

## JobEvent

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
background_job_id|uuid|FK|لا|BackgroundJob.id
sequence|integer|—|لا|التسلسل
occurred_at|timestamptz|—|لا|حدوث الحدث
message|text|—|لا|الرسالة

## BackupRun

الحقل | النوع | القيد | يقبل الغياب | المعنى أو المرجع
---|---|---|---|---
id|uuid|PK|لا|المعرف الداخلي
operator_id|uuid|FK|نعم|User.id
started_at|timestamptz|—|لا|البدء
finished_at|timestamptz|—|نعم|الانتهاء
size_bytes|bigint|—|نعم|الحجم بالبايت
destination|text|—|لا|الوجهة
outcome|text|—|لا|الحصيلة
