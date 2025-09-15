import fs from 'node:fs'
import Webmention from '@benjifs/wm'
import { parseStringPromise } from 'xml2js'

const {
	URL,
	LATEST_CHECKED = '.latest.cache',
	FEED_FILENAME = 'feed.xml',
} = process.env

const isFiletype = (path, ext) => new RegExp(`\\.${ext}$`, 'i').test(path)
const parseXML = async xml => {
	const result = await parseStringPromise(xml, { explicitArray: false })
	const items = result?.rss?.channel?.item?.map(item => ({ id: item.link }))
	return { items }
}

const fileRead = async (filename) => {
	if (!fs.existsSync(filename)) return
	const file = fs.readFileSync(filename, 'utf-8')
	if (isFiletype(filename, 'json')) return JSON.parse(file)
	if (isFiletype(filename, 'xml')) return await parseXML(file)
	return file
}
const fileWrite = (fn, data) => fs.writeFileSync(fn, data, null, 2)

const fetchFeed = async (url) => {
	const res = await fetch(url)
	if (!res.ok) throw new Error(`Could not find feed: ${url}`)
	if (res.headers.get('content-type')?.includes('application/json'))
		return await res.json()
	if (res.headers.get('content-type')?.includes('application/xml'))
		return await parseXML(await res.text())
}

const sources = []

export async function onPostBuild({ constants, inputs, utils: { cache } }) {
	const feed = inputs?.feed || FEED_FILENAME || 'feed.xml'
	let latest
	if (await cache.restore(LATEST_CHECKED)) {
		latest = await fileRead(LATEST_CHECKED)
		console.log(`Found cache. Latest checked item: ${latest}`)
	}
	if (!latest) {
		console.log(`Reading active feed: ${URL}/${feed}`)
		try {
			const currentFeed = await fetchFeed(`${URL}/${feed}`)
			if (!currentFeed?.items)
				return console.log(`No items found in ${URL}/${feed}. Exiting!`)
			latest = currentFeed.items[0].id
			console.log(`Latest item in feed: ${latest}`)
		} catch (err) {
			console.error(err?.message)
			return
		}
	}

	const newestFeed = await fileRead(`./${constants.PUBLISH_DIR}/${feed}`)
	if (!newestFeed?.items)
		return console.log(`Could not read ./${constants.PUBLISH_DIR}/${feed}. Exiting!`)
	for (const item of newestFeed.items) {
		if (item.id && item.id === latest) break
		console.log('Add:', item.id)
		sources.push(item.id)
	}

	if (sources.length) {
		console.log(`Set cache to ${sources[0]}`)
		fileWrite(LATEST_CHECKED, sources[0])
		await cache.save(LATEST_CHECKED)
	}
}

const sendWebmention = (url, send) => new Promise((resolve) => {
	const wm = new Webmention({ send })
	wm.on('end', () => resolve())
	wm.on('error', e => console.error(`  [ERROR]`, e))

	wm.on('endpoints', targets => {
		if (!targets) return console.log(' └─ No targets found')
		for (const target of targets) {
			console.log(`  Found target: ${target.target}`)
		}
	})

	wm.on('sent', res => {
		console.log(`  └─ [${res.endpoint.type}] ${res.source} to ${res.endpoint.url}`)
		if (res.error)
			console.log(`  └─ [ERROR] Could not send webmentions to ${res.endpoint.url}`)
	})

	console.log(`⇒ ${url}`)
	wm.fetch(url)
})

export async function onSuccess({ constants }) {
	console.log(`Found ${sources.length} sources`)
	if (constants.IS_LOCAL) console.log('Running locally. Webmentions will not send')
	for (const source of sources) {
		await sendWebmention(source, !constants.IS_LOCAL)
	}
}
