/* ============================================================
 * categories.js — 收支分類定義（含香港常用圖示）
 * ============================================================ */
window.App = window.App || {};
App.data = App.data || {};

App.data.categories = [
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

App.data.categoryMap = {};
App.data.categories.forEach(c => { App.data.categoryMap[c.id] = c; });

App.data.getCategory = function (id) {
  return App.data.categoryMap[id] || { id: id, name: '未分類', icon: '❓', type: 'expense', color: '#94a3b8' };
};
