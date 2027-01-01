// Emoji are written without U+FE0F here: the same one is saved with or without it, depending on the keyboard.

// What the backend gives new things. Any other emoji was chosen by somebody.
const DEFAULTS = { folder: ['📁'], list: ['📋'], note: ['📝', '📄'], board: ['🧩', '🗂'], table: ['🧮'] }

export const PICTOGRAMS = {
  '📁': 'folder', '📋': 'clipboard', '📝': 'memo', '🛒': 'cart', '🛍': 'cart', '🏠': 'home', '🏡': 'home',
  '💼': 'briefcase', '🎯': 'target', '🔧': 'wrench', '🛠': 'wrench', '🔨': 'wrench',
  '🌱': 'seedling', '🌿': 'seedling', '🪴': 'seedling', '🌻': 'flower', '🌼': 'flower', '🌷': 'flower', '🌸': 'flower',
  '🍽': 'meal', '🍴': 'meal', '🎨': 'palette', '🏃': 'runner', '📓': 'notebook', '📔': 'notebook',
  '📒': 'ledger', '📖': 'ledger', '📕': 'book', '📗': 'book', '📘': 'book', '📙': 'book', '📚': 'books',
  '🗒': 'notepad', '🧠': 'brain', '💡': 'bulb', '⭐': 'star', '🌟': 'star', '🗺': 'map', '🪐': 'planet',
  '🧭': 'compass', '🎛': 'sliders', '📐': 'set-square', '📏': 'set-square', '🔗': 'link', '✨': 'sparkles',
  '🌌': 'night', '🌙': 'night', '🧱': 'bricks', '📊': 'bar-chart', '📈': 'stats', '📉': 'stats',
  '💰': 'coins', '💶': 'coins', '💵': 'coins', '🧾': 'receipt',
  '📅': 'calendar', '📆': 'calendar', '🗓': 'calendar', '🏷': 'tag', '📦': 'parcel',
  '🚗': 'car', '🚙': 'car', '✈': 'plane', '❄': 'snowflake', '🎿': 'skier', '⛷': 'skier', '🧺': 'basket',
  '🧹': 'broom', '📥': 'inbox', '🎁': 'gift', '🎄': 'christmas-tree', '🎉': 'cake', '🎂': 'cake',
  '❤': 'heart', '💛': 'heart', '💚': 'heart', '💙': 'heart',
  '🐾': 'paw', '🐶': 'paw', '🐱': 'paw', '🐕': 'paw', '🐈': 'paw', '👶': 'baby',
  '👨‍👩‍👧': 'people', '👥': 'people', '👪': 'people', '🛏': 'bed', '🛁': 'bath', '🚿': 'bath', '🛋': 'sofa',
  '🔑': 'key', '📷': 'camera', '📸': 'camera', '🎬': 'film', '🎥': 'film', '🎵': 'music', '🎶': 'music',
  '🎮': 'gamepad', '💻': 'laptop', '🖥': 'laptop', '📱': 'phone', '💊': 'pill', '🏥': 'pill',
  '🏋': 'dumbbell', '💪': 'dumbbell', '🚲': 'bike', '🚴': 'bike', '⛺': 'tent', '🏕': 'tent',
  '☀': 'sun', '🌞': 'sun', '🏖': 'sun', '🔥': 'flame', '💧': 'drop', '🚰': 'drop', '🔌': 'bolt', '⚡': 'bolt',
  '☕': 'coffee', '🎓': 'graduation', '🐛': 'bug', '🌍': 'globe', '🌎': 'globe', '🌏': 'globe',
  '🚩': 'flag', '🏁': 'flag', '📌': 'pin', '📍': 'pin', '🔒': 'lock', '🔔': 'bell', '⏰': 'bell',
}

/** The name of the icon to draw for a folder, list, note, board or table; null = show the emoji itself. */
export function entityIcon(kind, emoji) {
  const plain = emoji?.replaceAll('\uFE0F', '')
  if (!plain || DEFAULTS[kind]?.includes(plain)) return kind
  return Object.hasOwn(PICTOGRAMS, plain) ? PICTOGRAMS[plain] : null
}
