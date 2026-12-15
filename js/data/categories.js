/* ============================================================
 * categories.js — 收支分類定義（含香港常用圖示）
 * ============================================================ */
window.App = window.App || {};
App.data = App.data || {};

// 內建分類（唯讀基準，不會被自訂分類覆蓋）
App.data.builtin = [
  // 支出
  { id: 'food',      name: '餐飲',       icon: '🍜', type: 'expense', color: '#f97316' },
  { id: 'groceries', name: '超市買餸',   icon: '🛒', type: 'expense', color: '#84cc16' },
  { id: 'transport', name: '交通',       icon: '🚇', type: 'expense', color: '#0ea5e9' },
  { id: 'shopping',  name: '購物',       icon: '🛍️', type: 'expense', color: '#ec4899' },
  { id: 'rent',      name: '租金/住屋',  icon: '🏠', type: 'expense', color: '#8b5cf6' },
  { id: 'utilities', name: '水電煤',     icon: '💡', type: 'expense', color: '#eab308' },
  { id: 'telecom',   name: '電訊上網',   icon: '📱', type: 'expense', color: '#14b8a6' },
  { id: 'subscription', name: '訂閱服務', icon: '🔁', type: 'expense', color: '#a855f7' },
  { id: 'entertainment', name: '娛樂',   icon: '🎬', type: 'expense', color: '#f43f5e' },
  { id: 'health',    name: '醫療健康',   icon: '💊', type: 'expense', color: '#22c55e' },
  { id: 'travel',    name: '旅行',       icon: '✈️', type: 'expense', color: '#06b6d4' },
  { id: 'education', name: '教育',       icon: '📚', type: 'expense', color: '#3b82f6' },
  { id: 'insurance', name: '保險',       icon: '🛡️', type: 'expense', color: '#64748b' },
  { id: 'fitness',   name: '運動健身',   icon: '🏋️', type: 'expense', color: '#ef4444' },
  { id: 'pets',      name: '寵物',       icon: '🐾', type: 'expense', color: '#d946ef' },
  { id: 'loan_out',  name: '借出款項',   icon: '🤝', type: 'expense', color: '#7c3aed' },
  { id: 'other_expense', name: '其他支出', icon: '💸', type: 'expense', color: '#94a3b8' },
  // 收入
  { id: 'salary',    name: '薪金',       icon: '💼', type: 'income', color: '#16a34a' },
  { id: 'bonus',     name: '獎金/花紅',  icon: '🎉', type: 'income', color: '#65a30d' },
  { id: 'interest',  name: '利息/股息',  icon: '📈', type: 'income', color: '#0891b2' },
  { id: 'gift_in',   name: '收到款項',   icon: '🧧', type: 'income', color: '#dc2626' },
  { id: 'loan_in',   name: '收回借出',   icon: '🔄', type: 'income', color: '#7c3aed' },
  { id: 'other_income', name: '其他收入', icon: '🪙', type: 'income', color: '#0d9488' },
];

// 虛擬分類：由群組墊支／還款自動產生的現金流分類。
// 只存在於 categoryMap（供顯示與統計），不會出現在任何分類選擇器中。
// 簡化邏輯（不看方向）：還款（還錢）＝收入、墊支（借錢）＝支出。
App.data.virtual = [
  { id: 'grp_advance',   name: '群組墊支', icon: '👥', type: 'expense', color: '#f97316', virtual: true },
  { id: 'grp_repay_in',  name: '收回借出款', icon: '💰', type: 'income',  color: '#22c55e', virtual: true },
];

App.data.categoryMap = {};
App.data.categories = App.data.builtin.slice();

/**
 * 以「內建（扣除已刪除的預設）+ 自訂」重建分類清單。自訂項目可含 parentId 指向父分類（僅兩層）。
 * customs: [{ id, name, icon, type, color, parentId }]
 * removed: 已被刪除的內建分類 id 陣列（永久記憶於本機，不再出現在選擇器）
 */
App.data.rebuild = function (customs, removed) {
  const gone = new Set(removed || []);
  const list = App.data.builtin.filter(c => !gone.has(c.id)).concat((customs || []).map(c => ({
    id: c.id,
    name: c.name || '自訂分類',
    icon: c.icon || '🏷️',
    type: c.type === 'income' ? 'income' : 'expense',
    color: c.color || '#38bdf8',
    parentId: c.parentId || null,
    custom: true,
  })));
  App.data.categories = list;
  App.data.categoryMap = {};
  list.forEach(c => { App.data.categoryMap[c.id] = c; });
  // 虛擬分類只進 categoryMap（可被 getCategory / displayName 解析），不進 categories（選擇器）
  (App.data.virtual || []).forEach(c => { App.data.categoryMap[c.id] = c; });
};

/** 依類型取得分類清單：父分類在前，其子分類緊隨其後（孤兒子分類排在最後）*/
App.data.listFor = function (type) {
  const all = App.data.categories.filter(c => c.type === type);
  const out = [];
  all.filter(c => !c.parentId).forEach(p => {
    out.push(p);
    all.filter(c => c.parentId === p.id).forEach(s => out.push(s));
  });
  all.filter(c => c.parentId && !App.data.categoryMap[c.parentId]).forEach(s => out.push(s));
  return out;
};

/** 某分類的直屬子分類 */
App.data.childrenOf = function (parentId) {
  return App.data.categories.filter(c => c.parentId === parentId);
};

App.data.getCategory = function (id) {
  return App.data.categoryMap[id] || { id: id, name: '未分類', icon: '❓', type: 'expense', color: '#94a3b8' };
};

// ── 借貸動作（借錢清單 / 總覽共用）──────────────────────────────
// 借貸分類只有 loan_out / loan_in 兩個，無法區分「借出」與「還錢」；
// 故另以 loanAction 記錄實際動作，讓總覽與借錢清單以一致方式顯示同一筆紀錄。
App.data.loanActions = {
  lend:    { label: '借出', icon: '🤝', isIncome: false, desc: '我借錢給對方' },
  repay:   { label: '還錢', icon: '💸', isIncome: false, desc: '我還錢給對方' },
  borrow:  { label: '借入', icon: '📥', isIncome: true,  desc: '我向對方借錢' },
  collect: { label: '收回', icon: '💰', isIncome: true,  desc: '對方還錢給我' },
};
/** 是否為借貸分類 */
App.data.isLoanCat = function (id) { return id === 'loan_out' || id === 'loan_in'; };
/** 交易的借貸動作；未記錄時依分類推回（loan_in→收回，loan_out→借出）。*/
App.data.loanActionOf = function (t) {
  if (!t) return null;
  return (t.loanAction && App.data.loanActions[t.loanAction]) ? t.loanAction
    : (t.categoryId === 'loan_in' ? 'collect' : 'lend');
};

/** 顯示名稱：子分類以「父 › 子」呈現 */
App.data.displayName = function (id) {
  const c = App.data.getCategory(id);
  if (c.parentId) {
    const p = App.data.categoryMap[c.parentId];
    if (p) return p.name + ' › ' + c.name;
  }
  return c.name;
};

App.data.rebuild([], []);
