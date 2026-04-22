import qrcode from 'qrcode-generator'
import QrScanner from 'qr-scanner'
import qrScannerWorkerSource from 'qr-scanner/qr-scanner-worker.min.js?url'

// 配置 QrScanner Worker 路径
QrScanner.WORKER_PATH = qrScannerWorkerSource

// 配置常量
const CONF_DEFAULT = { 
    style: 'square', 
    ecc: 'H', 
    fg: '#000000', 
    bg: '#ffffff', 
    res: '800' 
}
const LIVE_SCAN_INTERVAL_MS = 220
const DEFAULT_INPUT_HINT = '扫码支持实时识别，也可从相册导入二维码图片'
const SUPPORTED_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'])

// 应用状态
let state = { ...CONF_DEFAULT }
let cache = { logo: null, logoUrl: null, bg: null, bgUrl: null }
let renderTimer = null
let scanSession = { active: false, scanner: null }
let lastRenderData = null

// DOM 缓存
const dom = {
    inputText: null,
    inputHint: null,
    scanStatus: null,
    scanModal: null,
    scanVideo: null,
    scanFile: null,
    charInfo: null,
    progressBar: null,
    errorPanel: null,
    canvas: null,
    btnCopy: null,
    btnPaste: null,
    btnClear: null,
    downloadBtns: [],
    fileLogo: null,
    fileBg: null,
    labelLogo: null,
    labelBg: null,
    options: {}
}

/**
 * 初始化 DOM 缓存
 */
function initDomCache() {
    dom.inputText = document.getElementById('input-text')
    dom.inputHint = document.getElementById('input-action-hint')
    dom.scanStatus = document.getElementById('scan-status')
    dom.scanModal = document.getElementById('scan-modal')
    dom.scanVideo = document.getElementById('scan-video')
    dom.scanFile = document.getElementById('scan-file')
    dom.charInfo = document.getElementById('char-info')
    dom.progressBar = document.getElementById('progress-bar')
    dom.errorPanel = document.getElementById('error-panel')
    dom.canvas = document.getElementById('main-canvas')
    dom.qrImage = document.getElementById('qr-result-img')
    dom.btnCopy = document.getElementById('btn-copy')
    dom.btnPaste = document.getElementById('btn-paste')
    dom.btnClear = document.getElementById('btn-clear')
    dom.fileLogo = document.getElementById('file-logo')
    dom.fileBg = document.getElementById('file-bg')
    dom.labelLogo = document.getElementById('label-logo')
    dom.labelBg = document.getElementById('label-bg')
    
    dom.downloadBtns = [
        document.getElementById('btn-download-png'),
        document.getElementById('btn-download-jpg'),
        document.getElementById('btn-download-svg')
    ]

    const optIds = ['opt-style', 'opt-ecc', 'opt-res', 'color-fg', 'color-bg', 'text-fg', 'text-bg']
    optIds.forEach(id => {
        dom.options[id] = document.getElementById(id)
    })
}

/**
 * 同步文本框高度
 */
function syncTextareaHeight() {
    const textarea = dom.inputText
    if (!textarea) return
    if (!window.matchMedia('(max-width: 900px)').matches) {
        textarea.style.height = ''
        return
    }
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.max(textarea.scrollHeight, 148)}px`
}

/**
 * 设置输入提示信息
 */
function setInputHint(message, tone = '') {
    if (dom.inputHint) {
        dom.inputHint.textContent = message
        dom.inputHint.className = `input-action-hint${tone ? ` is-${tone}` : ''}`
    }
}

/**
 * 设置扫码状态信息
 */
function setScanStatus(message) {
    if (dom.scanStatus) dom.scanStatus.textContent = message
}

/**
 * 设置导出按钮状态
 */
function setExportActionsEnabled(enabled) {
    dom.downloadBtns.forEach(btn => {
        if (btn) btn.disabled = !enabled
    })
}

/**
 * 更新输入操作按钮状态
 */
function updateInputActions() {
    const text = dom.inputText?.value || ''
    if (dom.btnCopy) dom.btnCopy.disabled = text.length === 0
    if (dom.btnPaste) dom.btnPaste.disabled = text.length !== 0
    if (dom.btnClear) dom.btnClear.disabled = text.length === 0
}

/**
 * 设置输入内容并触发渲染
 */
function setInputText(value, message = '') {
    if (!dom.inputText) return
    dom.inputText.value = value
    syncTextareaHeight()
    updateInputActions()
    render()
    if (message) setInputHint(message, 'success')
}

/**
 * 应用状态到 UI
 */
function applyStateToUI() {
    const setVal = (id, val) => {
        const el = dom.options[id]
        if (el) el.value = val
    }
    setVal('opt-style', state.style)
    setVal('opt-ecc', state.ecc)
    setVal('color-fg', state.fg)
    setVal('text-fg', state.fg.toUpperCase())
    setVal('color-bg', state.bg)
    setVal('text-bg', state.bg.toUpperCase())
    setVal('opt-res', state.res)
    
    const previewFg = document.getElementById('preview-fg')
    const previewBg = document.getElementById('preview-bg')
    if (previewFg) previewFg.style.backgroundColor = state.fg
    if (previewBg) previewBg.style.backgroundColor = state.bg
}

/**
 * 更新颜色状态
 */
function updateColor(type) {
    const colorInput = dom.options[`color-${type}`]
    const textInput = dom.options[`text-${type}`]
    const preview = document.getElementById(`preview-${type}`)
    if (!colorInput || !textInput || !preview) return
    
    state[type] = colorInput.value
    textInput.value = state[type].toUpperCase()
    preview.style.backgroundColor = state[type]
    
    debouncedRender()
}

/**
 * 防抖渲染
 */
function debouncedRender() {
    if (renderTimer) clearTimeout(renderTimer)
    renderTimer = setTimeout(syncAndRender, 100)
}

/**
 * 同步状态并渲染
 */
function syncAndRender() {
    state = {
        style: dom.options['opt-style']?.value || state.style,
        ecc: dom.options['opt-ecc']?.value || state.ecc,
        fg: dom.options['color-fg']?.value || state.fg,
        bg: dom.options['color-bg']?.value || state.bg,
        res: dom.options['opt-res']?.value || state.res
    }
    localStorage.setItem('qr_pro_v7_config', JSON.stringify(state))
    render()
}

/**
 * 重置配置
 */
function resetConfig() {
    if (confirm("确定要重置所有设置吗？图片素材将被清除。")) {
        state = { ...CONF_DEFAULT }
        cache = { logo: null, logoUrl: null, bg: null, bgUrl: null }
        if (dom.fileLogo) dom.fileLogo.value = ""
        if (dom.fileBg) dom.fileBg.value = ""
        if (dom.labelLogo) dom.labelLogo.innerText = "上传 Logo (居中)"
        if (dom.labelBg) dom.labelBg.innerText = "上传背景图 (叠加)"
        
        applyStateToUI()
        localStorage.removeItem('qr_pro_v7_config')
        updateInputActions()
        setInputHint(DEFAULT_INPUT_HINT)
        render()
    }
}

/**
 * 复制输入文本
 */
async function copyInputText() {
    const text = dom.inputText?.value || ''
    if (!text) return
    try {
        await navigator.clipboard.writeText(text)
        setInputHint('已复制当前内容', 'success')
    } catch (error) {
        console.warn('Clipboard write failed:', error)
        setInputHint('复制失败：当前环境不支持或未授权', 'error')
    }
}

/**
 * 粘贴到输入框
 */
async function pasteIntoInput() {
    if (dom.inputText?.value) return
    try {
        const text = await navigator.clipboard.readText()
        if (!text) {
            setInputHint('剪贴板中没有可粘贴的文本', 'error')
            return
        }
        setInputText(text, '已填入剪贴板内容')
    } catch (error) {
        console.warn('Clipboard read failed:', error)
        setInputHint('粘贴失败：当前环境不支持或未授权', 'error')
    }
}

/**
 * 清空输入
 */
function clearInputText() {
    if (!dom.inputText?.value) return
    setInputText('', '已清空输入内容')
}

/**
 * 开始扫码流程
 */
async function startScanFlow() {
    if (!navigator.mediaDevices?.getUserMedia) {
        dom.scanFile?.click()
        return
    }

    try {
        await openLiveScanner()
    } catch (error) {
        console.warn('Live scanner failed:', error)
        setInputHint('无法开启摄像头，请改用相册导入', 'error')
    }
}

/**
 * 开启实时扫码
 */
async function openLiveScanner() {
    closeLiveScanner()
    if (dom.scanModal) {
        dom.scanModal.classList.add('is-open')
        dom.scanModal.setAttribute('aria-hidden', 'false')
    }
    document.body.style.overflow = 'hidden'
    setScanStatus('正在准备摄像头…')

    try {
        const video = dom.scanVideo
        if (!video) throw new Error('Video element not found')
        
        const scanner = new QrScanner(
            video,
            (result) => {
                const text = typeof result === 'string' ? result : result?.data
                if (!text) return
                closeLiveScanner()
                setInputText(text, '扫码成功，已填入内容')
            },
            {
                preferredCamera: 'environment',
                maxScansPerSecond: Math.round(1000 / LIVE_SCAN_INTERVAL_MS),
                highlightScanRegion: true,
                highlightCodeOutline: true,
                returnDetailedScanResult: true
            }
        )

        scanSession.scanner = scanner
        await scanner.start()
        scanSession.active = true
        setScanStatus('将二维码置于框内，识别后会自动填入')
    } catch (error) {
        stopLiveScannerSession()
        setScanStatus('无法打开摄像头，请确保已授权并重试')
        throw error
    }
}

/**
 * 停止扫码会话
 */
function stopLiveScannerSession() {
    if (scanSession.scanner) {
        try {
            scanSession.scanner.stop()
            scanSession.scanner.destroy()
        } catch (e) {
            console.warn('Scanner stop failed:', e)
        }
    }

    // 强制停止所有摄像头轨道，确保指示灯关闭
    if (dom.scanVideo && dom.scanVideo.srcObject) {
        const stream = dom.scanVideo.srcObject
        if (stream instanceof MediaStream) {
            stream.getTracks().forEach(track => {
                track.stop()
                track.enabled = false
            })
        }
        dom.scanVideo.pause()
        dom.scanVideo.srcObject = null
    }

    scanSession.active = false
    scanSession.scanner = null
}

/**
 * 关闭实时扫码弹窗
 */
function closeLiveScanner() {
    stopLiveScannerSession()
    if (dom.scanModal) {
        dom.scanModal.classList.remove('is-open')
        dom.scanModal.setAttribute('aria-hidden', 'true')
    }
    document.body.style.overflow = ''
    setScanStatus('正在准备摄像头…')
}

/**
 * 处理文件扫码
 */
async function handleScanFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setInputHint('正在识别二维码…')
    try {
        const result = await QrScanner.scanImage(file, { returnDetailedScanResult: true })
        const text = result?.data
        if (!text) {
            setInputHint('未识别到二维码，请更换更清晰的图片', 'error')
            return
        }
        setInputText(text, '解析成功，已填入内容')
    } catch (error) {
        console.warn('File scan failed:', error)
        setInputHint('扫码失败：无法解析该图片', 'error')
    } finally {
        e.target.value = ''
    }
}

/**
 * 加载图片素材（Logo/背景）
 */
function loadMedia(e, type) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!SUPPORTED_MEDIA_TYPES.has(file.type)) {
        e.target.value = ''
        setInputHint('仅支持 PNG、JPG、WEBP、GIF 格式图片', 'error')
        return
    }

    const labelEl = type === 'logo' ? dom.labelLogo : dom.labelBg
    if (labelEl) {
        labelEl.innerText = file.name.length > 15 ? file.name.substring(0, 12) + "..." : file.name
    }

    const reader = new FileReader()
    reader.onload = (f) => {
        const img = new Image()
        img.onload = () => {
            cache[type] = img
            cache[type + 'Url'] = f.target.result
            render()
        }
        img.onerror = () => setInputHint('图片加载失败', 'error')
        img.src = f.target.result
    }
    reader.onerror = () => setInputHint('文件读取失败', 'error')
    reader.readAsDataURL(file)
}

/**
 * 核心渲染逻辑
 */
function render() {
    if (!dom.inputText) return
    const rawText = dom.inputText.value
    const text = rawText || " "
    
    if (dom.charInfo) dom.charInfo.innerText = `${rawText.length} / 1000`
    if (dom.progressBar) dom.progressBar.style.width = `${Math.min((rawText.length / 1000) * 100, 100)}%`

    try {
        // qrcode-generator 处理 UTF-8 需要通过 encodeURIComponent 转义
        const utf8Str = unescape(encodeURIComponent(text))
        const qr = qrcode(0, state.ecc)
        qr.addData(utf8Str)
        qr.make()

        if (dom.errorPanel) dom.errorPanel.style.display = 'none'
        drawCanvas(qr)
    } catch (e) {
        lastRenderData = null
        setExportActionsEnabled(false)
        console.warn('Render failed:', e)
        if (dom.errorPanel) dom.errorPanel.style.display = 'flex'
    }
}

/**
 * 绘制 Canvas
 */
function drawCanvas(qr) {
    const canvas = dom.canvas
    if (!canvas) return
    const res = parseInt(state.res)
    canvas.width = res
    canvas.height = res
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return
    
    const modules = qr.getModuleCount()
    const quietZone = 2 
    const cellSize = res / (modules + quietZone * 2)
    
    // 绘制背景
    ctx.fillStyle = state.bg
    ctx.fillRect(0, 0, res, res)

    if (cache.bg) {
        ctx.drawImage(cache.bg, 0, 0, res, res)
        ctx.fillStyle = "rgba(255,255,255,0.7)" // 叠加一层半透明背景提升对比度
        ctx.fillRect(0, 0, res, res)
    }

    // 绘制二维码数据点
    ctx.fillStyle = state.fg
    for (let r = 0; r < modules; r++) {
        for (let c = 0; c < modules; c++) {
            if (qr.isDark(r, c)) {
                const x = (c + quietZone) * cellSize
                const y = (r + quietZone) * cellSize
                const isFinder = (r < 7 && c < 7) || (r < 7 && c >= modules - 7) || (r >= modules - 7 && c < 7)
                
                if (state.style === 'square') {
                    ctx.fillRect(x, y, cellSize + 0.6, cellSize + 0.6)
                } else if (state.style === 'fluid') {
                    if (isFinder) {
                        ctx.fillRect(x, y, cellSize + 0.6, cellSize + 0.6)
                    } else {
                        ctx.beginPath()
                        ctx.arc(x + cellSize/2, y + cellSize/2, cellSize * 0.45, 0, Math.PI * 2)
                        ctx.fill()
                    }
                } else if (state.style === 'cartoon') {
                    if (isFinder) {
                        ctx.beginPath()
                        ctx.roundRect(x, y, cellSize + 0.5, cellSize + 0.5, cellSize * 0.35)
                        ctx.fill()
                    } else {
                        ctx.beginPath()
                        ctx.roundRect(x + cellSize*0.1, y + cellSize*0.1, cellSize*0.8, cellSize*0.8, cellSize * 0.3)
                        ctx.fill()
                    }
                }
            }
        }
    }

    // 绘制中心 Logo
    if (cache.logo) {
        const logoSize = res * 0.22
        const pos = (res - logoSize) / 2
        
        ctx.fillStyle = "#ffffff"
        ctx.shadowColor = "rgba(0,0,0,0.1)"
        ctx.shadowBlur = 10
        ctx.beginPath()
        ctx.roundRect(pos - 6, pos - 6, logoSize + 12, logoSize + 12, 14)
        ctx.fill()
        ctx.shadowColor = "transparent"

        ctx.save()
        ctx.beginPath()
        ctx.roundRect(pos, pos, logoSize, logoSize, 10)
        ctx.clip()
        ctx.drawImage(cache.logo, pos, pos, logoSize, logoSize)
        ctx.restore()
    }
    
    lastRenderData = { qr, modules, quietZone, cellSize, res }
    
    // 同步到 img 标签以支持手机长按保存/分享
    if (dom.qrImage && dom.canvas) {
        dom.qrImage.src = dom.canvas.toDataURL('image/png', 0.95)
    }

    setExportActionsEnabled(true)
}

/**
 * 下载位图图片
 */
function download(fmt) {
    if (!lastRenderData || !dom.canvas) return
    const link = document.createElement('a')
    link.download = `qrcode_${Date.now()}.${fmt}`
    link.href = dom.canvas.toDataURL(`image/${fmt}`, 0.95)
    link.click()
}

/**
 * 导出 SVG 矢量图
 */
function downloadSVG() {
    if (!lastRenderData) return
    const { qr, modules, quietZone, cellSize, res } = lastRenderData
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${res}" height="${res}" viewBox="0 0 ${res} ${res}">`
    
    // 背景
    svg += `<rect width="100%" height="100%" fill="${state.bg}" />`
    if (cache.bgUrl) {
        svg += `<image href="${cache.bgUrl}" width="${res}" height="${res}" opacity="0.3" preserveAspectRatio="xMidYMid slice" />`
    }

    // 二维码点
    for (let r = 0; r < modules; r++) {
        for (let c = 0; c < modules; c++) {
            if (qr.isDark(r, c)) {
                const x = (c + quietZone) * cellSize
                const y = (r + quietZone) * cellSize
                const isFinder = (r < 7 && c < 7) || (r < 7 && c >= modules - 7) || (r >= modules - 7 && c < 7)

                if (state.style === 'square') {
                    svg += `<rect x="${x}" y="${y}" width="${cellSize + 0.1}" height="${cellSize + 0.1}" fill="${state.fg}"/>`
                } else if (state.style === 'fluid') {
                    if (isFinder) {
                        svg += `<rect x="${x}" y="${y}" width="${cellSize + 0.1}" height="${cellSize + 0.1}" fill="${state.fg}"/>`
                    } else {
                        svg += `<circle cx="${x + cellSize/2}" cy="${y + cellSize/2}" r="${cellSize * 0.45}" fill="${state.fg}"/>`
                    }
                } else if (state.style === 'cartoon') {
                    const radius = isFinder ? cellSize * 0.35 : cellSize * 0.3
                    const offset = isFinder ? 0 : cellSize * 0.1
                    const size = isFinder ? cellSize + 0.1 : cellSize * 0.8
                    svg += `<rect x="${x + offset}" y="${y + offset}" width="${size}" height="${size}" rx="${radius}" fill="${state.fg}"/>`
                }
            }
        }
    }

    // Logo
    if (cache.logoUrl) {
        const lSize = res * 0.22
        const lPos = (res - lSize) / 2
        svg += `<rect x="${lPos-6}" y="${lPos-6}" width="${lSize+12}" height="${lSize+12}" rx="14" fill="#ffffff" />`
        svg += `<image href="${cache.logoUrl}" x="${lPos}" y="${lPos}" width="${lSize}" height="${lSize}" preserveAspectRatio="xMidYMid slice" clip-path="inset(0% round 10px)" />`
    }

    svg += `</svg>`
    
    const blob = new Blob([svg], { type: 'image/svg+xml' })
    const link = document.createElement('a')
    const objectUrl = URL.createObjectURL(blob)
    link.href = objectUrl
    link.download = `qrcode_vector_${Date.now()}.svg`
    link.click()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
}

/**
 * 初始化应用
 */
function init() {
    initDomCache()
    
    if (!dom.inputText) {
        console.error('CRITICAL: Required DOM elements not found')
        return
    }

    // 加载持久化配置
    const saved = localStorage.getItem('qr_pro_v7_config')
    if (saved) {
        try {
            const parsed = JSON.parse(saved)
            state = { ...CONF_DEFAULT, ...parsed }
        } catch (e) { console.warn("Config restore failed", e) }
    }
    
    applyStateToUI()
    
    // 绑定事件
    dom.inputText.addEventListener('input', () => {
        syncTextareaHeight()
        updateInputActions()
        setInputHint(DEFAULT_INPUT_HINT)
        debouncedRender()
    })

    dom.options['opt-style']?.addEventListener('change', debouncedRender)
    dom.options['opt-ecc']?.addEventListener('change', debouncedRender)
    dom.options['opt-res']?.addEventListener('change', debouncedRender)
    dom.options['color-fg']?.addEventListener('change', () => updateColor('fg'))
    dom.options['color-bg']?.addEventListener('change', () => updateColor('bg'))
    
    document.querySelector('.btn-reset')?.addEventListener('click', resetConfig)
    dom.fileLogo?.addEventListener('change', (e) => loadMedia(e, 'logo'))
    dom.fileBg?.addEventListener('change', (e) => loadMedia(e, 'bg'))
    
    document.getElementById('btn-scan')?.addEventListener('click', startScanFlow)
    dom.btnCopy?.addEventListener('click', copyInputText)
    dom.btnPaste?.addEventListener('click', pasteIntoInput)
    dom.btnClear?.addEventListener('click', clearInputText)
    
    dom.scanFile?.addEventListener('change', handleScanFile)
    document.getElementById('scan-close')?.addEventListener('click', closeLiveScanner)
    document.getElementById('scan-cancel')?.addEventListener('click', closeLiveScanner)
    document.getElementById('scan-album')?.addEventListener('click', () => {
        closeLiveScanner()
        dom.scanFile?.click()
    })
    
    dom.scanModal?.addEventListener('click', (e) => {
        if (e.target.id === 'scan-modal') closeLiveScanner()
    })

    dom.downloadBtns[0]?.addEventListener('click', () => download('png'))
    dom.downloadBtns[1]?.addEventListener('click', () => download('jpeg'))
    dom.downloadBtns[2]?.addEventListener('click', downloadSVG)

    window.addEventListener('pagehide', closeLiveScanner)
    
    // 记录初始宽度，防止移动端滚动时地址栏收起触发 resize 导致布局跳动
    let lastWidth = window.innerWidth
    window.addEventListener('resize', () => {
        if (window.innerWidth !== lastWidth) {
            lastWidth = window.innerWidth
            syncTextareaHeight()
        }
    })
    
    // 初始状态
    syncTextareaHeight()
    updateInputActions()
    setExportActionsEnabled(false)
    render()
}

// 启动
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
} else {
    init()
}
