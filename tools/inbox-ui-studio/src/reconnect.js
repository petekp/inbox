const key = 'studio-link:' + location.pathname

function handles() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('studio-sync', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('links')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
}

export async function storeLink(session) {
  const id = crypto.randomUUID()
  const database = await handles()
  try {
    await new Promise((resolve, reject) => {
      const tx = database.transaction('links', 'readwrite')
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
      tx.objectStore('links').put({ handle: session.handle, disk: session.disk }, id)
    })
    sessionStorage.setItem(key, id)
  } finally {
    database.close()
  }
}

export async function takeLink() {
  const id = sessionStorage.getItem(key)
  if (!id) return null
  sessionStorage.removeItem(key)
  const database = await handles()
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction('links', 'readwrite')
      const store = tx.objectStore('links')
      const read = store.get(id)
      store.delete(id)
      tx.oncomplete = () => resolve(read.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    database.close()
  }
}
