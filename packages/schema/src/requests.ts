import { z } from 'zod';

// 申請の説明です。任意で、未入力は null です。
const requestDescription = z
  .string()
  .nullable()
  .meta({ title: '説明', description: '申請の説明。省くと説明なし' });

// 申請の金額です。任意の整数で、未入力は null です。
const requestAmount = z
  .number({ error: '金額は整数で入力してください。' })
  .int('金額は整数で入力してください。')
  .nullable()
  .meta({ title: '金額', description: '金額（円）。省くと金額なし' });

// 申請の作成・編集の入力です。画面とサーバーの両方で検証します。title は画面の項目名で、AIの確認カードに使います。
// 種別は未選択の空から選ぶため、選んだかどうかで検証します。説明と金額は省くことができ、省いたときは null です。
export const requestSchema = z.object({
  title: z
    .string()
    .min(1, '件名を入力してください。')
    .meta({ title: '件名', description: '申請の件名' }),
  description: requestDescription.default(null),
  requestTypeId: z
    .uuid('申請種別を選んでください。')
    .meta({ title: '申請種別', description: '申請種別のID。有効な種別だけを選べる' }),
  amount: requestAmount.default(null),
});

// 却下・差戻しの理由の入力です。
export const reasonSchema = z.object({
  reason: z
    .string()
    .min(1, '理由を入力してください。')
    .meta({ title: '理由', description: '却下・差戻しの理由' }),
});

// 申請の一覧のタブです。すべて・自分が承認するもの・自分の申請です。
export const requestTab = z.enum(['all', 'approve', 'mine']);

// 申請の一覧の期間です。作成日時が今月・先月のもの、またはすべてです。
export const requestPeriod = z.enum(['thisMonth', 'lastMonth', 'all']);

// 申請の一覧の検索条件です。画面ではURLのクエリ文字列から作ります。
// 絞り込みの条件は省くことができ、省いた条件は null として扱います。
export const requestConditionsSchema = z.object({
  tab: requestTab.meta({ description: 'all：すべて、approve：自分が承認するもの（承認者以上）、mine：自分の申請' }),
  q: z
    .string()
    .nullable()
    .default(null)
    .meta({ description: '件名、または申請者の名前・メールの部分一致' }),
  type: z
    .uuid()
    .nullable()
    .default(null)
    .meta({ description: '申請種別のID' }),
  period: requestPeriod.meta({ description: '作成日時の期間。thisMonth：今月、lastMonth：先月、all：すべて' }),
  department: z
    .uuid()
    .nullable()
    .default(null)
    .meta({ description: '部署のID。全体管理者だけに効く' }),
  page: z
    .number()
    .int()
    .min(1)
    .meta({ description: 'ページ番号（1から）' }),
});

// 申請の一覧の検索条件の型です。
export type RequestConditions = z.infer<typeof requestConditionsSchema>;

// 申請の状態の値です。DB の列の定義にも使います。
export const requestStatuses = ['draft', 'submitted', 'approved', 'rejected', 'withdrawn'] as const;

// 申請の状態です。
export const requestStatus = z
  .enum(requestStatuses)
  .meta({ description: '申請の状態。draft：下書き、submitted：提出済み、approved：承認済み、rejected：却下済み、withdrawn：取下げ済み' });

// 申請の一覧の1件です。
export const requestItemSchema = z.object({
  id: z.string().meta({ description: '申請のID' }),
  title: z.string().meta({ description: '申請の件名' }),
  status: requestStatus,
  amount: z
    .number()
    .int()
    .nullable()
    .meta({ description: '金額（円）' }),
  requesterSub: z.string().meta({ description: '申請者の利用者識別子' }),
  requesterName: z
    .string()
    .nullable()
    .meta({ description: '申請者の名前' }),
  requestTypeName: z.string().meta({ description: '申請種別の名前' }),
  departmentName: z.string().meta({ description: '部署の名前' }),
  submittedAt: z
    .string()
    .nullable()
    .meta({ description: '提出日時。未提出なら null' }),
});

// 申請の一覧のタブごとの件数です。
export const requestCountsSchema = z.object({ all: z.number().int(), approve: z.number().int(), mine: z.number().int() });

// 申請の一覧です。タブごとの件数と、このページの申請を返します。
export const requestListSchema = z.object({
  tab: requestTab.meta({ description: '表示したタブ。承認者でなければ approve は all になる' }),
  canApprove: z.boolean().meta({ description: '自分が承認するもののタブを使えるか' }),
  counts: requestCountsSchema.meta({ description: 'タブごとの件数' }),
  total: z
    .number()
    .int()
    .meta({ description: '表示したタブの件数' }),
  start: z
    .number()
    .int()
    .meta({ description: 'このページの先頭の位置（0から）' }),
  requests: z.array(requestItemSchema),
});

// 申請の詳細です。
export const requestDetailSchema = z.object({
  id: z.string().meta({ description: '申請のID' }),
  title: z.string().meta({ description: '申請の件名' }),
  description: z
    .string()
    .nullable()
    .meta({ description: '申請の説明' }),
  amount: z
    .number()
    .int()
    .nullable()
    .meta({ description: '金額（円）' }),
  status: requestStatus,
  requestTypeId: z.string().meta({ description: '申請種別のID' }),
  requestTypeName: z.string().meta({ description: '申請種別の名前' }),
  departmentName: z.string().meta({ description: '部署の名前' }),
  requesterSub: z.string().meta({ description: '申請者の利用者識別子' }),
  requesterName: z
    .string()
    .nullable()
    .meta({ description: '申請者の名前' }),
  createdAt: z.string().meta({ description: '作成日時' }),
  submittedAt: z
    .string()
    .nullable()
    .meta({ description: '提出日時' }),
  approvedAt: z
    .string()
    .nullable()
    .meta({ description: '承認日時' }),
  rejectedAt: z
    .string()
    .nullable()
    .meta({ description: '却下日時' }),
  rejectionReason: z
    .string()
    .nullable()
    .meta({ description: '却下の理由' }),
  withdrawnAt: z
    .string()
    .nullable()
    .meta({ description: '取下げ日時' }),
  returnedAt: z
    .string()
    .nullable()
    .meta({ description: '差戻し日時' }),
  returnReason: z
    .string()
    .nullable()
    .meta({ description: '差戻しの理由' }),
});

// 利用者がその申請に対してできる操作です。
export const requestOperationsSchema = z.object({
  update: z.boolean().meta({ description: '編集できるか' }),
  submit: z.boolean().meta({ description: '提出できるか' }),
  withdraw: z.boolean().meta({ description: '取り下げられるか' }),
  delete: z.boolean().meta({ description: '削除できるか' }),
  approve: z.boolean().meta({ description: '承認できるか' }),
  reject: z.boolean().meta({ description: '却下できるか' }),
  return: z.boolean().meta({ description: '差し戻せるか' }),
});

// 申請の操作の遷移先の状態です。編集は下書きのまま、削除は申請を消すため null です。
export const requestTransitions = {
  update: 'draft',
  submit: 'submitted',
  withdraw: 'withdrawn',
  delete: null,
  approve: 'approved',
  reject: 'rejected',
  return: 'draft',
} satisfies Record<keyof z.infer<typeof requestOperationsSchema>, z.infer<typeof requestStatus> | null>;

// 申請の作成・編集で選べる申請種別です。
export const requestTypeOptionSchema = z.object({
  id: z.string().meta({ description: '申請種別のID' }),
  name: z.string().meta({ description: '申請種別の名前' }),
});

// 操作する申請の指定です。詳細・提出・取下げ・承認の入力と、作成・編集・状態の変更の結果に使います。
export const requestIdSchema = z.object({
  requestId: z.uuid().meta({ title: '申請', description: '申請のID' }),
});

// 申請の編集で変える内容です。渡した項目だけを変えます。省いた項目を null にしないため、説明と金額は既定値のない項目にします。
export const requestChangesSchema = requestSchema.extend({ description: requestDescription, amount: requestAmount }).partial();

// 申請の編集の入力です。対象の申請と、変える項目だけです。
export const requestUpdateSchema = requestChangesSchema.extend(requestIdSchema.shape);

// 申請の却下・差戻しの入力です。対象の申請と、理由です。
export const requestReasonSchema = reasonSchema.extend(requestIdSchema.shape);

// 申請の詳細と、利用者がその申請に対してAIのツールでできる操作です。削除のツールはないため、削除できるかは含めません。
export const requestWithOperationsSchema = requestDetailSchema.extend({ operations: requestOperationsSchema.omit({ delete: true }) });

// 申請の作成・編集で選べる申請種別の一覧です。
export const requestTypeOptionsSchema = z.object({ requestTypes: z.array(requestTypeOptionSchema) });

// 申請の一覧・詳細・できる操作・申請種別の選択肢の型です。
export type RequestList = z.infer<typeof requestListSchema>;
export type RequestItem = z.infer<typeof requestItemSchema>;
export type RequestCounts = z.infer<typeof requestCountsSchema>;
export type RequestStatus = z.infer<typeof requestStatus>;
export type RequestPeriod = z.infer<typeof requestPeriod>;
export type RequestDetail = z.infer<typeof requestDetailSchema>;
export type RequestChanges = z.infer<typeof requestChangesSchema>;
export type RequestOperations = z.infer<typeof requestOperationsSchema>;
export type RequestTypeOption = z.infer<typeof requestTypeOptionSchema>;
