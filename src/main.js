import qrcode from 'qrcode-generator'

// Constants
const CONF_DEFAULT = { style: 'square', ecc: 'H', fg: '#000000', bg: '#ffffff', res: '800' }
const SUPPORTED_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'])
const MAX_CHARS = 1000

// State management
let state = new Proxy({ ...CONF_DEFAULT }, {
    set(target, key, value) {
        target[key] = value
        if (['style', 'ecc', 'res'].includes(key)) {
            debouncedRender()
            saveConfig()
        }
        return true
    }
})

let colorSaveTimer = null
function scheduleColorSave() {
    if (colorSaveTimer) clearTimeout(colorSaveTimer)
    colorSaveTimer = setTimeout(saveConfig, 500)
}

let cache = { logo: null, logoUrl: null, bg: null, bgUrl: null }
let renderTimer = null
let scanSession = { scanner: null }
let lastRenderData = null

// DOM Elements
let dom = {}
const $ = (id) => document.getElementById(id)

function initDom() {
    dom = {
        inputText: $('input-text'),
        inputHint: $('input-action-hint'),
        scanStatus: $('scan-status'),
        scanModal: $('scan-modal'),
        scanFile: $('scan-file'),
        charInfo: $('char-info'),
        progressBar: $('progress-bar'),
        errorPanel: $('error-panel'),
        canvas: $('main-canvas'),
        qrImage: $('qr-result-img'),
        btnCopy: $('btn-copy'),
        btnPaste: $('btn-paste'),
        btnClear: $('btn-clear'),
        fileLogo: $('file-logo'),
        fileBg: $('file-bg'),
        labelLogo: $('label-logo'),
        labelBg: $('label-bg'),
        previewFg: $('preview-fg'),
        previewBg: $('preview-bg'),
        downloadBtns: [$('btn-download-png'), $('btn-download-jpg'), $('btn-download-svg')],
        options: {
            style: $('opt-style'),
            ecc: $('opt-ecc'),
            res: $('opt-res'),
            colorFg: $('color-fg'),
            colorBg: $('color-bg'),
            textFg: $('text-fg'),
            textBg: $('text-bg')
        }
    }
}

// Initialization
function init() {
    initDom()
    if (!dom.inputText) return
    loadConfig()
    setupEventListeners()
    syncTextareaHeight()
    updateInputActions()
    render()
}

function loadConfig() {
    const saved = localStorage.getItem('qr_pro_v7_config')
    if (saved) {
        try {
            const parsed = JSON.parse(saved)
            Object.assign(state, parsed)
            applyStateToUI()
        } catch (e) { console.error('Failed to load config', e) }
    }
}

function saveConfig() {
    localStorage.setItem('qr_pro_v7_config', JSON.stringify(state))
}

function applyStateToUI() {
    if (!dom.options?.style) return
    dom.options.style.value = state.style
    dom.options.ecc.value = state.ecc
    dom.options.res.value = state.res
    dom.options.colorFg.value = state.fg
    dom.options.textFg.value = state.fg.toUpperCase()
    dom.options.colorBg.value = state.bg
    dom.options.textBg.value = state.bg.toUpperCase()
    if (dom.previewFg) dom.previewFg.style.backgroundColor = state.fg
    if (dom.previewBg) dom.previewBg.style.backgroundColor = state.bg
}

// UI Helpers
function syncTextareaHeight() {
  const textarea = dom.inputText
  if (!textarea) return
  if (window.innerWidth <= 900) {
    textarea.style.height = `${Math.max(textarea.scrollHeight, 148)}px`
  } else {
    textarea.style.height = ''
  }
}

function setInputHint(message, tone = '') {
    if (!dom.inputHint) return
    dom.inputHint.textContent = message
    dom.inputHint.className = `input-action-hint${tone ? ` is-${tone}` : ''}`
}

function updateInputActions() {
    if (!dom.inputText) return
    const text = dom.inputText.value
    if (dom.btnCopy) dom.btnCopy.disabled = !text
    if (dom.btnPaste) dom.btnPaste.disabled = !!text
    if (dom.btnClear) dom.btnClear.disabled = !text
}

function setInputText(value, message = '') {
    if (!dom.inputText) return
    dom.inputText.value = value
    syncTextareaHeight()
    updateInputActions()
    if (message) setInputHint(message, 'success')
    render()
}

// Event Handlers
function setupEventListeners() {
    dom.inputText?.addEventListener('input', () => {
        syncTextareaHeight()
        updateInputActions()
        setInputHint('支持实时扫码或图片导入')
        debouncedRender()
    })

    dom.options?.style?.addEventListener('change', e => state.style = e.target.value)
    dom.options?.ecc?.addEventListener('change', e => state.ecc = e.target.value)
    dom.options?.res?.addEventListener('change', e => state.res = e.target.value)

    dom.options?.colorFg?.addEventListener('input', e => {
        state.fg = e.target.value
        scheduleColorSave()
        debouncedRender()
        if (dom.options.textFg) dom.options.textFg.value = state.fg.toUpperCase()
        if (dom.previewFg) dom.previewFg.style.backgroundColor = state.fg
    })

    dom.options?.colorBg?.addEventListener('input', e => {
        state.bg = e.target.value
        scheduleColorSave()
        debouncedRender()
        if (dom.options.textBg) dom.options.textBg.value = state.bg.toUpperCase()
        if (dom.previewBg) dom.previewBg.style.backgroundColor = state.bg
    })

    document.querySelector('.btn-reset')?.addEventListener('click', resetConfig)
    dom.btnCopy?.addEventListener('click', copyInputText)
    dom.btnPaste?.addEventListener('click', pasteIntoInput)
    dom.btnClear?.addEventListener('click', () => setInputText('', '已清空内容'))

    dom.fileLogo?.addEventListener('change', e => loadMedia(e, 'logo'))
    dom.fileBg?.addEventListener('change', e => loadMedia(e, 'bg'))

    $('btn-scan')?.addEventListener('click', startScanFlow)
    dom.scanFile?.addEventListener('change', handleScanFile)
    $('scan-close')?.addEventListener('click', closeLiveScanner)
    $('scan-cancel')?.addEventListener('click', closeLiveScanner)
    $('scan-album')?.addEventListener('click', () => { closeLiveScanner(); dom.scanFile?.click() })
    dom.scanModal?.addEventListener('click', e => { if (e.target === dom.scanModal) closeLiveScanner() })

    if (dom.downloadBtns?.[0]) dom.downloadBtns[0].addEventListener('click', () => download('png'))
    if (dom.downloadBtns?.[1]) dom.downloadBtns[1].addEventListener('click', () => download('jpeg'))
    if (dom.downloadBtns?.[2]) dom.downloadBtns[2].addEventListener('click', downloadSVG)

    window.addEventListener('pagehide', closeLiveScanner)
}

function debouncedRender() {
    if (renderTimer) clearTimeout(renderTimer)
    renderTimer = setTimeout(render, 100)
}

function resetConfig() {
    if (confirm("确定要重置所有设置吗？图片素材将被清除。")) {
        Object.assign(state, CONF_DEFAULT)
        cache = { logo: null, logoUrl: null, bg: null, bgUrl: null }
        if (dom.fileLogo) dom.fileLogo.value = ""
        if (dom.fileBg) dom.fileBg.value = ""
        if (dom.labelLogo) dom.labelLogo.innerText = "上传 Logo"
        if (dom.labelBg) dom.labelBg.innerText = "背景叠加"
        applyStateToUI()
        updateInputActions()
        setInputHint('支持实时扫码或图片导入')
        render()
    }
}

async function copyInputText() {
    try {
        await navigator.clipboard.writeText(dom.inputText.value)
        setInputHint('已复制当前内容', 'success')
    } catch (e) { setInputHint('复制失败', 'error') }
}

async function pasteIntoInput() {
    try {
        const text = await navigator.clipboard.readText()
        if (!text) return setInputHint('剪贴板中没有文本', 'error')
        setInputText(text, '已填入剪贴板内容')
    } catch (e) { setInputHint('粘贴失败：请手动输入', 'error') }
}

// Media Loading
function loadMedia(e, type) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!SUPPORTED_MEDIA_TYPES.has(file.type)) {
        e.target.value = ''
        return setInputHint('不支持格式', 'error')
    }
    const labelEl = type === 'logo' ? dom.labelLogo : dom.labelBg
    if (labelEl) labelEl.innerText = file.name.length > 10 ? file.name.substring(0, 8) + "..." : file.name
    
    const reader = new FileReader()
    reader.onload = (f) => {
        const img = new Image()
        img.onload = () => {
            cache[type] = img
            cache[type + 'Url'] = f.target.result
            render()
        }
        img.src = f.target.result
    }
    reader.readAsDataURL(file)
}

// Scanner loader with BarcodeDetector fallback
async function scanFileWithDetector(file) {
    if ('BarcodeDetector' in window) {
        try {
            const detector = new BarcodeDetector({ formats: ['qr_code'] });
            const bitmap = await createImageBitmap(file);
            const codes = await detector.detect(bitmap);
            if (codes.length > 0) return codes[0].rawValue;
        } catch (e) { console.warn('BarcodeDetector failed, fallback to html5-qrcode', e); }
    }

    const { Html5Qrcode } = await import('html5-qrcode');
    const scanner = new Html5Qrcode("reader-container");
    return await scanner.scanFile(file, true);
}

async function getScannerInstance(elementId) {
    const { Html5Qrcode } = await import('html5-qrcode');
    return new Html5Qrcode(elementId);
}

// QR Scanning with html5-qrcode
async function startScanFlow() {
    if (!navigator.mediaDevices?.getUserMedia) return dom.scanFile.click()
    try { await openLiveScanner() } catch (e) { setInputHint('无法开启摄像头，请相册导入', 'error') }
}

async function openLiveScanner() {
    await stopLiveScannerSession()
    if (dom.scanModal) {
        dom.scanModal.classList.add('is-open')
        dom.scanModal.setAttribute('aria-hidden', 'false')
    }
    document.body.style.overflow = 'hidden'
    if (dom.scanStatus) dom.scanStatus.textContent = '正在启动摄像头...'
    
    try {
        const scanner = await getScannerInstance("reader-container")
        scanSession.scanner = scanner
        
        await scanner.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0 },
            (text) => {
                closeLiveScanner()
                setInputText(text, '扫码成功')
            },
            () => {}
        )
        
        if (dom.scanStatus) dom.scanStatus.textContent = '对准二维码进行识别'
    } catch (e) {
        console.error(e)
        if (dom.scanStatus) dom.scanStatus.textContent = '无法启动摄像头'
        throw e
    }
}

async function stopLiveScannerSession() {
    if (scanSession.scanner) {
        try { if (scanSession.scanner.isScanning) await scanSession.scanner.stop() }
        catch (e) { console.warn("Stop failed", e) }
        scanSession.scanner = null
    }
}

function closeLiveScanner() {
    stopLiveScannerSession()
    if (dom.scanModal) {
        dom.scanModal.classList.remove('is-open')
        dom.scanModal.setAttribute('aria-hidden', 'true')
    }
    document.body.style.overflow = ''
}

async function handleScanFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setInputHint('正在解析中…')
    
    try {
        const result = await scanFileWithDetector(file)
        setInputText(result, '解析成功')
    } catch (error) {
        console.error(error)
        setInputHint('未能识别。请确保内容清晰且完整', 'error')
    } finally {
        e.target.value = ''
    }
}

function getQRMatrix(text, ecc) {
    try {
        const qr = qrcode(0, ecc)
        qr.addData(text)
        qr.make()
        return qr
    } catch (e) { return null }
}

function forEachModule(qr, callback) {
    const size = qr.getModuleCount()
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (qr.isDark(r, c)) {
                const isFinder = (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7)
                callback(r, c, isFinder)
            }
        }
    }
}

function render() {
    if (!dom.inputText) return
    const text = dom.inputText.value || " "
    if (dom.charInfo) dom.charInfo.innerText = `${text.length} / ${MAX_CHARS}`
    if (dom.progressBar) dom.progressBar.style.width = `${Math.min((text.length / MAX_CHARS) * 100, 100)}%`
    
    const qr = getQRMatrix(text, state.ecc)
    if (!qr) {
        lastRenderData = null
        if (dom.errorPanel) dom.errorPanel.style.display = 'flex'
        dom.downloadBtns?.forEach(btn => { if (btn) btn.disabled = true })
        return
    }

    if (dom.errorPanel) dom.errorPanel.style.display = 'none'
    draw(qr)
}

function draw(qr) {
    const res = parseInt(state.res), canvas = dom.canvas
    if (!canvas) return
    canvas.width = canvas.height = res
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return
    
    const modules = qr.getModuleCount(), quietZone = 2, cellSize = res / (modules + quietZone * 2)

    ctx.fillStyle = state.bg
    ctx.fillRect(0, 0, res, res)
    if (cache.bg) {
        ctx.drawImage(cache.bg, 0, 0, res, res)
        ctx.fillStyle = "rgba(255,255,255,0.7)"; ctx.fillRect(0, 0, res, res)
    }

    ctx.fillStyle = state.fg
    forEachModule(qr, (r, c, isFinder) => {
        const x = (c + quietZone) * cellSize, y = (r + quietZone) * cellSize
        drawModule(ctx, x, y, cellSize, isFinder, state.style)
    })

    if (cache.logo) {
        const logoSize = res * 0.22, pos = (res - logoSize) / 2
        ctx.fillStyle = "#ffffff"; ctx.shadowColor = "rgba(0,0,0,0.1)"; ctx.shadowBlur = 10
        ctx.beginPath()
        if (ctx.roundRect) ctx.roundRect(pos - 6, pos - 6, logoSize + 12, logoSize + 12, 14)
        else ctx.rect(pos - 6, pos - 6, logoSize + 12, logoSize + 12)
        ctx.fill(); ctx.shadowColor = "transparent"
        
        ctx.save(); ctx.beginPath()
        if (ctx.roundRect) ctx.roundRect(pos, pos, logoSize, logoSize, 10)
        else ctx.rect(pos, pos, logoSize, logoSize)
        ctx.clip(); ctx.drawImage(cache.logo, pos, pos, logoSize, logoSize); ctx.restore()
    }

    lastRenderData = { qr, quietZone, cellSize, res }
    if (dom.qrImage) dom.qrImage.src = canvas.toDataURL('image/png', 0.95)
    dom.downloadBtns?.forEach(btn => { if (btn) btn.disabled = false })
}

function drawModule(ctx, x, y, size, isFinder, style) {
    const bleed = style === 'square' ? 0.6 : 0
    if (style === 'square') {
        ctx.fillRect(x, y, size + bleed, size + bleed)
    } else if (style === 'fluid') {
        if (isFinder) ctx.fillRect(x, y, size + 0.6, size + 0.6)
        else { ctx.beginPath(); ctx.arc(x + size/2, y + size/2, size*0.45, 0, Math.PI*2); ctx.fill() }
    }
}

function download(fmt) {
    if (!lastRenderData || !dom.canvas) return
    const link = document.createElement('a')
    link.download = `qrcode_${Date.now()}.${fmt}`
    link.href = dom.canvas.toDataURL(`image/${fmt}`, 0.95)
    link.click()
}

function downloadSVG() {
    if (!lastRenderData) return
    const { qr, cellSize, quietZone, res } = lastRenderData
    const size = qr.getModuleCount(), fg = state.fg
    let pathData = "", circles = ""

    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (qr.isDark(r, c)) {
                const x = (c + quietZone) * cellSize, y = (r + quietZone) * cellSize
                const isFinder = (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7)
                
                if (state.style === 'square' || (state.style === 'fluid' && isFinder)) {
                    pathData += `M${x},${y}h${cellSize + 0.1}v${cellSize + 0.1}h-${cellSize + 0.1}z `
                } else if (state.style === 'fluid') {
                    circles += `<circle cx="${x + cellSize/2}" cy="${y + cellSize/2}" r="${cellSize * 0.45}" fill="${fg}"/>`
                }
            }
        }
    }

    const s = res * 0.22, p = (res - s) / 2
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${res}" height="${res}" viewBox="0 0 ${res} ${res}">
        <defs><clipPath id="l-clip"><rect x="${p}" y="${p}" width="${s}" height="${s}" rx="10"/></clipPath></defs>
        <rect width="100%" height="100%" fill="${state.bg}"/>
        ${cache.bgUrl ? `<image href="${cache.bgUrl}" width="${res}" height="${res}" opacity="0.3" preserveAspectRatio="xMidYMid slice"/>` : ''}
        <path d="${pathData}" fill="${fg}"/>${circles}
        ${cache.logoUrl ? `<rect x="${p-6}" y="${p-6}" width="${s+12}" height="${s+12}" rx="14" fill="#ffffff"/>
        <image href="${cache.logoUrl}" x="${p}" y="${p}" width="${s}" height="${s}" clip-path="url(#l-clip)" preserveAspectRatio="xMidYMid slice"/>` : ''}
    </svg>`

    const blob = new Blob([svg], { type: 'image/svg+xml' }), url = URL.createObjectURL(blob), a = document.createElement('a')
    a.href = url; a.download = `qrcode_${Date.now()}.svg`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 100)
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init)
else init()
