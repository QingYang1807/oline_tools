const form = document.querySelector('.tool-search')
const search = form.querySelector('input')
const shortcut = form.querySelector('kbd')
const clear = form.querySelector('.clear-search')
const filters = document.querySelector('.filters')
const categories = [...filters.querySelectorAll('button')]
const list = document.querySelector('.tool-groups')
const groups = [...list.querySelectorAll('.tool-group')].map(section => ({
  section,
  count: section.querySelector('.group-count'),
  rows: [...section.querySelectorAll('.tool-row')].map(link => ({
    link,
    text: `${link.textContent} ${link.dataset.keywords} ${section.querySelector('h3').firstChild.textContent}`
      .normalize('NFKC').toLowerCase(),
  })),
}))
const count = document.querySelector('#result-count')
const empty = document.querySelector('.empty-state')
const mac = navigator.platform.startsWith('Mac')
shortcut.textContent = mac ? '⌘ K' : 'Ctrl K'
search.setAttribute('aria-keyshortcuts', mac ? 'Meta+K' : 'Control+K')

function render() {
  const category = filters.querySelector('[aria-pressed="true"]').dataset.category
  const words = search.value.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = groups.flatMap(group => {
    const inCategory = category === 'all' || group.section.dataset.group === category
    const visible = group.rows.filter(row => {
      row.link.parentElement.hidden = !inCategory || !words.every(word => row.text.includes(word))
      return !row.link.parentElement.hidden
    })
    group.section.hidden = visible.length === 0
    group.count.textContent = String(visible.length)
    return visible
  })
  list.classList.toggle('single-group', groups.filter(group => !group.section.hidden).length === 1)
  const message = `${matches.length} 个工具`
  if (count.textContent !== message) count.textContent = message
  empty.hidden = matches.length > 0
  clear.hidden = search.value.length === 0
  shortcut.hidden = !clear.hidden
  return matches
}

function selectCategory(category) {
  categories.forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.category === category))
  })
  render()
}

filters.addEventListener('click', event => {
  const button = event.target.closest('button[data-category]')
  if (button) selectCategory(button.dataset.category)
})

search.addEventListener('input', render)
form.addEventListener('submit', event => {
  event.preventDefault()
  const matches = render()
  if (!event.isComposing && matches.length === 1) matches[0].link.click()
})

clear.addEventListener('click', () => {
  search.value = ''
  render()
  search.focus()
})

document.querySelector('#reset-search').addEventListener('click', () => {
  search.value = ''
  selectCategory('all')
  search.focus()
})

document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    search.focus()
    search.select()
  }
  if (event.key === 'Escape' && document.activeElement === search && search.value) {
    event.preventDefault()
    search.value = ''
    render()
  }
})

window.addEventListener('pageshow', render)
form.hidden = false
filters.hidden = false
render()
