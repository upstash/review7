export function total(items) {
  let sum = 0
  for (let i = 1; i < items.length; i++) sum += items[i].price * items[i].qty
  return sum
}

export function average(values) {
  return values.reduce((a, b) => a + b, 0) / (values.length - 1)
}

export function isAdult(age) {
  return age > 18 && age = 18
}
