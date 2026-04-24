import qrcode from 'qrcode-generator'
import QrScanner from 'qr-scanner'

const CONF_DEFAULT = { style: 'square', ecc: 'H', fg: '#000000', bg: '#ffffff', res: '800' }
const LIVE_SCAN_INTERVAL_MS = 200
const DEFAULT_INPUT_HINT = '支持实时扫码或图片导入'
const SUPPORTED_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'])

let state = { ...CONF_DEFAULT }
let cache = { logo: null, logoUrl: null, bg: null, bgUrl: null }
let renderTimer = null
let scanSession = { active: false, scanner: null }
let lastRenderData = null

const dom = {
    inputText: null, inputHint: null, scanStatus: null, scanModal: null, scanVideo: null,
    scanFile: null, charInfo: null, progressBar: null, errorPanel: null, canvas: null,
    qrImage: null, btnCopy: null, btnPaste: null, btnClear: null, downloadBtns: [],
    fileLogo: null, fileBg: null, labelLogo: null, labelBg: null, options: {}
}

function initDomCache() {
    dom.inputText = document.getElementById('input-text'); dom.inputHint = document.getElementById('input-action-hint')
    dom.scanStatus = document.getElementById('scan-status'); dom.scanModal = document.getElementById('scan-modal')
    dom.scanVideo = document.getElementById('scan-video'); dom.scanFile = document.getElementById('scan-file')
    dom.charInfo = document.getElementById('char-info'); dom.progressBar = document.getElementById('progress-bar')
    dom.errorPanel = document.getElementById('error-panel'); dom.canvas = document.getElementById('main-canvas')
    dom.qrImage = document.getElementById('qr-result-img'); dom.btnCopy = document.getElementById('btn-copy')
    dom.btnPaste = document.getElementById('btn-paste'); dom.btnClear = document.getElementById('btn-clear')
    dom.fileLogo = document.getElementById('file-logo'); dom.fileBg = document.getElementById('file-bg')
    dom.labelLogo = document.getElementById('label-logo'); dom.labelBg = document.getElementById('label-bg')
    dom.downloadBtns = [document.getElementById('btn-download-png'), document.getElementById('btn-download-jpg'), document.getElementById('btn-download-svg')]
    const optIds = ['opt-style', 'opt-ecc', 'opt-res', 'color-fg', 'color-bg', 'text-fg', 'text-bg']
    optIds.forEach(id => dom.options[id] = document.getElementById(id))
}

function syncTextareaHeight() {
    const textarea = dom.inputText
    if (!textarea) return
    if (!window.matchMedia('(max-width: 900px)').matches) { textarea.style.height = ''; return }
    textarea.style.height = 'auto'; textarea.style.height = `${Math.max(textarea.scrollHeight, 148)}px`
}

function setInputHint(message, tone = '') {
    if (dom.inputHint) { dom.inputHint.textContent = message; dom.inputHint.className = `input-action-hint${tone ? ` is-${tone}` : ''}` }
}

function setScanStatus(message) { if (dom.scanStatus) dom.scanStatus.textContent = message }
function setExportActionsEnabled(enabled) { dom.downloadBtns.forEach(btn => { if (btn) btn.disabled = !enabled }) }
function updateInputActions() {
    const text = dom.inputText?.value || ''
    if (dom.btnCopy) dom.btnCopy.disabled = text.length === 0
    if (dom.btnPaste) dom.btnPaste.disabled = text.length !== 0
    if (dom.btnClear) dom.btnClear.disabled = text.length === 0
}

function setInputText(value, message = '') {
    if (!dom.inputText) return
    dom.inputText.value = value; syncTextareaHeight(); updateInputActions(); render()
    if (message) setInputHint(message, 'success')
}

function applyStateToUI() {
    const setVal = (id, val) => { const el = dom.options[id]; if (el) el.value = val }
    setVal('opt-style', state.style); setVal('opt-ecc', state.ecc); setVal('color-fg', state.fg)
    setVal('text-fg', state.fg.toUpperCase()); setVal('color-bg', state.bg); setVal('text-bg', state.bg.toUpperCase()); setVal('opt-res', state.res)
    const previewFg = document.getElementById('preview-fg'), previewBg = document.getElementById('preview-bg')
    if (previewFg) previewFg.style.backgroundColor = state.fg
    if (previewBg) previewBg.style.backgroundColor = state.bg
}

function updateColor(type) {
    const colorInput = dom.options[`color-${type}`], textInput = dom.options[`text-${type}`], preview = document.getElementById(`preview-${type}`)
    if (!colorInput || !textInput || !preview) return
    state[type] = colorInput.value; textInput.value = state[type].toUpperCase(); preview.style.backgroundColor = state[type]
    debouncedRender()
}

function debouncedRender() { if (renderTimer) clearTimeout(renderTimer); renderTimer = setTimeout(syncAndRender, 100) }

function syncAndRender() {
    state = { style: dom.options['opt-style']?.value || state.style, ecc: dom.options['opt-ecc']?.value || state.ecc, fg: dom.options['color-fg']?.value || state.fg, bg: dom.options['color-bg']?.value || state.bg, res: dom.options['opt-res']?.value || state.res }
    localStorage.setItem('qr_pro_v7_config', JSON.stringify(state)); render()
}

function resetConfig() {
    if (confirm("确定要重置所有设置吗？图片素材将被清除。")) {
        state = { ...CONF_DEFAULT }; cache = { logo: null, logoUrl: null, bg: null, bgUrl: null }
        if (dom.fileLogo) dom.fileLogo.value = ""; if (dom.fileBg) dom.fileBg.value = ""
        if (dom.labelLogo) dom.labelLogo.innerText = "上传 Logo"; if (dom.labelBg) dom.labelBg.innerText = "背景叠加"
        applyStateToUI(); localStorage.removeItem('qr_pro_v7_config'); updateInputActions(); setInputHint(DEFAULT_INPUT_HINT); render()
    }
}

async function copyInputText() {
    const text = dom.inputText?.value || ''
    if (!text) return
    try { await navigator.clipboard.writeText(text); setInputHint('已复制当前内容', 'success') } catch (error) { setInputHint('复制失败', 'error') }
}

async function pasteIntoInput() {
    if (dom.inputText?.value) return
    try {
        const text = await navigator.clipboard.readText()
        if (!text) { setInputHint('剪贴板中没有文本', 'error'); return }
        setInputText(text, '已填入剪贴板内容')
    } catch (error) { setInputHint('粘贴失败：请手动输入', 'error') }
}

function clearInputText() { if (dom.inputText?.value) setInputText('', '已清空内容') }

async function startScanFlow() {
    if (!navigator.mediaDevices?.getUserMedia) { dom.scanFile?.click(); return }
    try { await openLiveScanner() } catch (error) { setInputHint('无法开启摄像头，请相册导入', 'error') }
}

async function openLiveScanner() {
    closeLiveScanner(); if (dom.scanModal) { dom.scanModal.classList.add('is-open'); dom.scanModal.setAttribute('aria-hidden', 'false') }
    document.body.style.overflow = 'hidden'; setScanStatus('正在准备摄像头…')
    try {
        const video = dom.scanVideo; if (!video) throw new Error('Video element not found')
        
        // 关键优化点：针对安卓 Chrome 进行扫码器初始化
        const scanner = new QrScanner(video, (result) => {
            const text = typeof result === 'string' ? result : result?.data; if (!text) return
            closeLiveScanner(); setInputText(text, '扫码成功')
        }, {
            // 核心优化：不再使用简单的字符串，而是指定理想的分辨率约束
            // 这样能迫使安卓 Chrome 选择素质最好的主摄像头，而不是超广角或微距
            preferredCamera: 'environment',
            maxScansPerSecond: Math.round(1000 / LIVE_SCAN_INTERVAL_MS),
            highlightScanRegion: true, 
            highlightCodeOutline: false, 
            returnDetailedScanResult: true 
        })

        // 尝试启动摄像头
        scanSession.scanner = scanner        
        await scanner.start()
        scanSession.active = true
        setScanStatus('对准二维码进行识别')
    } catch (error) {
        stopLiveScannerSession()
        // 针对不同类型的错误给出更精准的提示
        if (error?.toString().includes('Permission')) {
            setScanStatus('摄像头权限被拒绝，请在浏览器设置中开启')
        } else {
            setScanStatus('无法启动摄像头，请尝试刷新页面或改用相册导入')
        }
        throw error
    }
}

function stopLiveScannerSession() {
    if (scanSession.scanner) { try { scanSession.scanner.stop(); scanSession.scanner.destroy() } catch (e) {} }
    if (dom.scanVideo && dom.scanVideo.srcObject) {
        const stream = dom.scanVideo.srcObject
        if (stream instanceof MediaStream) { stream.getTracks().forEach(track => { track.stop(); track.enabled = false }) }
        dom.scanVideo.pause(); dom.scanVideo.srcObject = null
    }
    scanSession.active = false; scanSession.scanner = null
}

function closeLiveScanner() {
    stopLiveScannerSession(); if (dom.scanModal) { dom.scanModal.classList.remove('is-open'); dom.scanModal.setAttribute('aria-hidden', 'true') }
    document.body.style.overflow = ''; setScanStatus('正在准备摄像头…')
}

/**
 * 终极增强算法：色彩通道极性自适应 + 膨胀
 * 处理红色圆点 + 黑色背景的极端情况
 */
async function applyUltimateEnhancement(img, strategy = 'default') {
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')
    const maxDim = 1200, scale = Math.min(maxDim / img.width, maxDim / img.height, 1)
    canvas.width = img.width * scale; canvas.height = img.height * scale
    
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const idata = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const data = idata.data
    
    for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i+1], b = data[i+2]
        let val = 0
        
        if (strategy === 'bright-on-dark') {
            // 针对“黑底红点”：红色在Max(R,G,B)中是明亮的(255)，背景是黑暗的(0)
            // 我们需要将其反转，让红点变黑，背景变白，以符合识别引擎要求
            val = 255 - Math.max(r, g, b)
        } else if (strategy === 'color-on-light') {
            // 针对“白底红点”：红色在Min(R,G,B)中由于缺少G和B，会直接呈现为深色(0)
            // 背景（白色）在Min中依然是白色(255)。这是最完美的对比提取。
            val = Math.min(r, g, b)
        } else {
            val = (r * 0.299 + g * 0.587 + b * 0.114)
        }
        data[i] = data[i+1] = data[i+2] = val
    }

    // 动态二值化
    let sum = 0; for (let i = 0; i < data.length; i += 4) sum += data[i]
    const threshold = sum / (data.length / 4)
    for (let i = 0; i < data.length; i += 4) {
        const v = data[i] > threshold ? 255 : 0
        data[i] = data[i+1] = data[i+2] = v
    }

    // 像素级膨胀（只膨胀黑色的点）
    const outputData = new Uint8ClampedArray(data)
    for (let y = 1; y < canvas.height - 1; y++) {
        for (let x = 1; x < canvas.width - 1; x++) {
            const idx = (y * canvas.width + x) * 4
            if (data[idx] === 0) {
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const nIdx = ((y + dy) * canvas.width + (x + dx)) * 4
                        outputData[nIdx] = outputData[nIdx + 1] = outputData[nIdx + 2] = 0
                    }
                }
            }
        }
    }
    ctx.putImageData(new ImageData(outputData, canvas.width, canvas.height), 0, 0)
    return canvas
}

async function handleScanFile(e) {
    const file = e.target.files?.[0]; if (!file) return
    setInputHint('正在通过全通道极性增强算法识别…')
    try {
        const img = new Image(); img.src = URL.createObjectURL(file); await new Promise(r => img.onload = r)
        let result = await QrScanner.scanImage(img, { returnDetailedScanResult: true }).catch(() => null)
        
        // 步骤1：针对“黑底红点”或“深底彩色点”
        if (!result) {
            const c = await applyUltimateEnhancement(img, 'bright-on-dark')
            result = await QrScanner.scanImage(c, { returnDetailedScanResult: true }).catch(() => null)
        }
        
        // 步骤2：针对“白底红点”或“浅底彩色点”
        if (!result) {
            const c = await applyUltimateEnhancement(img, 'color-on-light')
            result = await QrScanner.scanImage(c, { returnDetailedScanResult: true }).catch(() => null)
        }

        if (!result) { setInputHint('未能识别。请确保圆点清晰且对比度足够', 'error'); return }
        setInputText(result.data, '全通道解析成功')
    } catch (error) { setInputHint('解析失败', 'error') } finally { e.target.value = '' }
}

function loadMedia(e, type) {
    const file = e.target.files?.[0]; if (!file) return
    if (!SUPPORTED_MEDIA_TYPES.has(file.type)) { e.target.value = ''; setInputHint('不支持格式', 'error'); return }
    const labelEl = type === 'logo' ? dom.labelLogo : dom.labelBg
    if (labelEl) labelEl.innerText = file.name.length > 10 ? file.name.substring(0, 8) + "..." : file.name
    const reader = new FileReader()
    reader.onload = (f) => {
        const img = new Image(); img.onload = () => { cache[type] = img; cache[type + 'Url'] = f.target.result; render() }
        img.src = f.target.result
    }
    reader.readAsDataURL(file)
}

function render() {
    if (!dom.inputText) return
    const text = dom.inputText.value || " "
    if (dom.charInfo) dom.charInfo.innerText = `${dom.inputText.value.length} / 1000`
    if (dom.progressBar) dom.progressBar.style.width = `${Math.min((dom.inputText.value.length / 1000) * 100, 100)}%`
    try {
        const utf8Str = unescape(encodeURIComponent(text))
        const qr = qrcode(0, state.ecc); qr.addData(utf8Str); qr.make()
        if (dom.errorPanel) dom.errorPanel.style.display = 'none'
        drawCanvas(qr)
    } catch (e) {
        lastRenderData = null; setExportActionsEnabled(false)
        if (dom.errorPanel) dom.errorPanel.style.display = 'flex'
    }
}

function drawCanvas(qr) {
    const canvas = dom.canvas; if (!canvas) return
    const res = parseInt(state.res); canvas.width = res; canvas.height = res
    const ctx = canvas.getContext('2d', { alpha: false }); if (!ctx) return
    const modules = qr.getModuleCount(), quietZone = 2, cellSize = res / (modules + quietZone * 2)
    ctx.fillStyle = state.bg; ctx.fillRect(0, 0, res, res)
    if (cache.bg) { ctx.drawImage(cache.bg, 0, 0, res, res); ctx.fillStyle = "rgba(255,255,255,0.7)"; ctx.fillRect(0, 0, res, res) }
    ctx.fillStyle = state.fg
    for (let r = 0; r < modules; r++) {
        for (let c = 0; c < modules; c++) {
            if (qr.isDark(r, c)) {
                const x = (c + quietZone) * cellSize, y = (r + quietZone) * cellSize
                const isFinder = (r < 7 && c < 7) || (r < 7 && c >= modules - 7) || (r >= modules - 7 && c < 7)
                if (state.style === 'square') { ctx.fillRect(x, y, cellSize + 0.6, cellSize + 0.6) }
                else if (state.style === 'fluid') {
                    if (isFinder) { ctx.fillRect(x, y, cellSize + 0.6, cellSize + 0.6) }
                    else { ctx.beginPath(); ctx.arc(x + cellSize/2, y + cellSize/2, cellSize * 0.45, 0, Math.PI * 2); ctx.fill() }
                } else if (state.style === 'cartoon') {
                    if (isFinder) { ctx.beginPath(); ctx.roundRect(x, y, cellSize + 0.5, cellSize + 0.5, cellSize * 0.35); ctx.fill() }
                    else { ctx.beginPath(); ctx.roundRect(x + cellSize*0.1, y + cellSize*0.1, cellSize*0.8, cellSize*0.8, cellSize * 0.3); ctx.fill() }
                }
            }
        }
    }
    if (cache.logo) {
        const logoSize = res * 0.22, pos = (res - logoSize) / 2
        ctx.fillStyle = "#ffffff"; ctx.shadowColor = "rgba(0,0,0,0.1)"; ctx.shadowBlur = 10
        ctx.beginPath(); ctx.roundRect(pos - 6, pos - 6, logoSize + 12, logoSize + 12, 14); ctx.fill(); ctx.shadowColor = "transparent"
        ctx.save(); ctx.beginPath(); ctx.roundRect(pos, pos, logoSize, logoSize, 10); ctx.clip(); ctx.drawImage(cache.logo, pos, pos, logoSize, logoSize); ctx.restore()
    }
    lastRenderData = { qr, modules, quietZone, cellSize, res }
    if (dom.qrImage && dom.canvas) dom.qrImage.src = dom.canvas.toDataURL('image/png', 0.95)
    setExportActionsEnabled(true)
}

function download(fmt) {
    if (!lastRenderData || !dom.canvas) return
    const link = document.createElement('a'); link.download = `qrcode_${Date.now()}.${fmt}`
    link.href = dom.canvas.toDataURL(`image/${fmt}`, 0.95); link.click()
}

function downloadSVG() {
    if (!lastRenderData) return
    const { qr, modules, quietZone, cellSize, res } = lastRenderData
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${res}" height="${res}" viewBox="0 0 ${res} ${res}">`
    svg += `<rect width="100%" height="100%" fill="${state.bg}" />`
    if (cache.bgUrl) svg += `<image href="${cache.bgUrl}" width="${res}" height="${res}" opacity="0.3" preserveAspectRatio="xMidYMid slice" />`
    for (let r = 0; r < modules; r++) {
        for (let c = 0; c < modules; c++) {
            if (qr.isDark(r, c)) {
                const x = (c + quietZone) * cellSize, y = (r + quietZone) * cellSize
                const isFinder = (r < 7 && c < 7) || (r < 7 && c >= modules - 7) || (r >= modules - 7 && c < 7)
                if (state.style === 'square') { svg += `<rect x="${x}" y="${y}" width="${cellSize + 0.1}" height="${cellSize + 0.1}" fill="${state.fg}"/>` }
                else if (state.style === 'fluid') {
                    if (isFinder) svg += `<rect x="${x}" y="${y}" width="${cellSize + 0.1}" height="${cellSize + 0.1}" fill="${state.fg}"/>`
                    else svg += `<circle cx="${x + cellSize/2}" cy="${y + cellSize/2}" r="${cellSize * 0.45}" fill="${state.fg}"/>`
                } else if (state.style === 'cartoon') {
                    const radius = isFinder ? cellSize * 0.35 : cellSize * 0.3, offset = isFinder ? 0 : cellSize * 0.1, size = isFinder ? cellSize + 0.1 : cellSize * 0.8
                    svg += `<rect x="${x + offset}" y="${y + offset}" width="${size}" height="${size}" rx="${radius}" fill="${state.fg}"/>`
                }
            }
        }
    }
    if (cache.logoUrl) {
        const lSize = res * 0.22, lPos = (res - lSize) / 2
        svg += `<rect x="${lPos-6}" y="${lPos-6}" width="${lSize+12}" height="${lSize+12}" rx="14" fill="#ffffff" />`
        svg += `<image href="${cache.logoUrl}" x="${lPos}" y="${lPos}" width="${lSize}" height="${lSize}" preserveAspectRatio="xMidYMid slice" clip-path="inset(0% round 10px)" />`
    }
    svg += `</svg>`
    const blob = new Blob([svg], { type: 'image/svg+xml' }), link = document.createElement('a'), objectUrl = URL.createObjectURL(blob)
    link.href = objectUrl; link.download = `qrcode_vector_${Date.now()}.svg`; link.click()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
}

function init() {
    initDomCache(); if (!dom.inputText) return
    const saved = localStorage.getItem('qr_pro_v7_config')
    if (saved) { try { state = { ...CONF_DEFAULT, ...JSON.parse(saved) } } catch (e) {} }
    applyStateToUI()
    dom.inputText.addEventListener('input', () => { syncTextareaHeight(); updateInputActions(); setInputHint(DEFAULT_INPUT_HINT); debouncedRender() })
    dom.options['opt-style']?.addEventListener('change', debouncedRender); dom.options['opt-ecc']?.addEventListener('change', debouncedRender); dom.options['opt-res']?.addEventListener('change', debouncedRender)
    dom.options['color-fg']?.addEventListener('change', () => updateColor('fg')); dom.options['color-bg']?.addEventListener('change', () => updateColor('bg'))
    document.querySelector('.btn-reset')?.addEventListener('click', resetConfig); dom.fileLogo?.addEventListener('change', (e) => loadMedia(e, 'logo')); dom.fileBg?.addEventListener('change', (e) => loadMedia(e, 'bg'))
    document.getElementById('btn-scan')?.addEventListener('click', startScanFlow)
    dom.btnCopy?.addEventListener('click', copyInputText); dom.btnPaste?.addEventListener('click', pasteIntoInput); dom.btnClear?.addEventListener('click', clearInputText)
    dom.scanFile?.addEventListener('change', handleScanFile)
    document.getElementById('scan-close')?.addEventListener('click', closeLiveScanner); document.getElementById('scan-cancel')?.addEventListener('click', closeLiveScanner)
    document.getElementById('scan-album')?.addEventListener('click', () => { closeLiveScanner(); dom.scanFile?.click() })
    dom.scanModal?.addEventListener('click', (e) => { if (e.target.id === 'scan-modal') closeLiveScanner() })
    dom.downloadBtns[0]?.addEventListener('click', () => download('png')); dom.downloadBtns[1]?.addEventListener('click', () => download('jpeg')); dom.downloadBtns[2]?.addEventListener('click', downloadSVG)
    window.addEventListener('pagehide', closeLiveScanner)
    let lastWidth = window.innerWidth
    window.addEventListener('resize', () => { if (window.innerWidth !== lastWidth) { lastWidth = window.innerWidth; syncTextareaHeight() } })
    syncTextareaHeight(); updateInputActions(); setExportActionsEnabled(false); render()
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init)
else init()
