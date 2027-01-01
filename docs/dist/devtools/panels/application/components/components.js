var Xt=Object.defineProperty;var C=(t,e)=>{for(var a in e)Xt(t,a,{get:e[a],enumerable:!0})};var ot={};C(ot,{AdsView:()=>Se});import"../../../ui/legacy/components/data_grid/data_grid.js";import"../../../ui/kit/kit.js";import*as ne from"../../../core/common/common.js";import*as T from"../../../core/i18n/i18n.js";import*as k from"../../../core/sdk/sdk.js";import*as Qe from"../../../ui/legacy/components/utils/utils.js";import*as se from"../../../ui/legacy/legacy.js";import*as A from"../../../ui/lit/lit.js";import*as Ze from"../../../ui/visual_logging/visual_logging.js";var Ye=`:host{padding:var(--sys-size-6);display:flex;flex-direction:column;overflow:auto}.ads-view-container{display:flex;flex-direction:column;flex:auto}.metrics-container{flex:0 0 auto;margin:0;border:var(--sys-size-1) solid var(--sys-color-divider);display:grid;grid-template-columns:repeat(2,1fr);gap:var(--sys-size-1);background-color:var(--sys-color-divider)}.metric-box{background-color:var(--sys-color-surface);padding:var(--sys-size-6);display:flex;flex-direction:column;align-items:center;justify-content:center}.metric-title{font-size:var(--sys-typescale-body4-size);color:var(--sys-color-on-surface-subtle);margin:0 0 var(--sys-size-3)}.metric-value{font-size:var(--sys-typescale-headline3-size);font-weight:bold;color:var(--sys-color-on-surface);display:flex;flex-direction:column;align-items:center;margin:0;gap:var(--sys-size-2)}.metric-average{font-size:var(--sys-typescale-body4-size);font-weight:normal;color:var(--sys-color-on-surface-subtle)}.metrics-title,
.ad-frames-title,
.ad-scripts-title,
.settings-title{color:var(--sys-color-on-surface);flex:0 0 auto;font-weight:bold;margin-bottom:var(--sys-size-5)}.ad-frames-data-grid,
.ad-scripts-data-grid{flex:auto}.ad-frames-container,
.ad-scripts-container{border:var(--sys-size-1) solid var(--sys-color-divider);display:flex;flex:1;flex-direction:column;margin-bottom:0;min-height:var(--sys-size-22);position:relative;overflow:hidden}.divider{border:none;border-top:var(--sys-size-1) solid var(--sys-color-divider);margin:var(--sys-size-8) 0 var(--sys-size-6)}.setting-text-container{display:flex;flex-direction:column}.setting-explanation{color:var(--sys-color-token-subtle);white-space:break-spaces;margin-top:0}.footer-text{margin-bottom:var(--sys-size-6)}.inline-icon{width:var(--sys-size-8);height:var(--sys-size-8);vertical-align:text-bottom}
/*# sourceURL=${import.meta.resolve("./adsView.css")} */`;var{html:ae}=A,{repeat:Yt}=A.Directives,{bindToSetting:Qt}=se.UIUtils,v={metrics:"Metrics",viewportAdDensity:"Viewport ad density",viewportAdCount:"Viewport ad count",totalCpuUsage:"Total CPU usage by ads",totalNetworkUsage:"Total network usage by ads",average:"(Average: {PH1})",adIframesTitle:"Ad iframes (total {PH1})",notAvailable:"N/A",unnamed:"<unnamed>",elementId:"Element ID",initialOrigin:"Initial origin",cpu:"CPU",network:"Network",adIframes:"Ad iframes",adScriptsTitle:"Ad scripts (total {PH1})",url:"URL",adScripts:"Ad scripts",settings:"Settings",highlightAds:"Highlight ads",highlightsElementsRedDetectedToBe:"Highlights elements (red) detected to be ads.",adDetectionMistakes:"Chrome’s ad detection can make mistakes.",learnMore:"Learn more"},Zt=T.i18n.registerUIStrings("panels/application/components/AdsView.ts",v),f=T.i18n.getLocalizedString.bind(void 0,Zt),ie=(t,e)=>t===void 0||t===-1?f(v.notAvailable):e(t),et=t=>ie(t,e=>T.TimeUtilities.millisToString(e)),tt=t=>ie(t,e=>T.ByteUtilities.bytesToString(e)),eo=(t,e,a)=>{let i=t.metrics,s=(n,u)=>ie(n,w=>u?new Intl.NumberFormat(T.DevToolsLocale.DevToolsLocale.instance().locale,{style:"percent",maximumFractionDigits:0}).format(w/100):new Intl.NumberFormat(T.DevToolsLocale.DevToolsLocale.instance().locale).format(w)),l=(n,u)=>ie(n,w=>u?new Intl.NumberFormat(T.DevToolsLocale.DevToolsLocale.instance().locale,{style:"percent",minimumFractionDigits:2,maximumFractionDigits:2}).format(w/100):new Intl.NumberFormat(T.DevToolsLocale.DevToolsLocale.instance().locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(w));A.render(ae`
    <style>${Ye}</style>
    <div class="ads-view-container" jslog=${Ze.pane("ads")}>
      <div class="metrics-title">${f(v.metrics)}</div>
      <dl class="metrics-container">
        <div class="metric-box">
          <dt class="metric-title">${f(v.viewportAdDensity)}</dt>
          <dd class="metric-value">
            <span>${s(i.viewportAdDensityByArea,!0)}</span>
            <span class="metric-average">${f(v.average,{PH1:l(i.averageViewportAdDensityByArea,!0)})}</span>
          </dd>
        </div>
        <div class="metric-box">
          <dt class="metric-title">${f(v.viewportAdCount)}</dt>
          <dd class="metric-value">
            <span>${s(i.viewportAdCount,!1)}</span>
            <span class="metric-average">${f(v.average,{PH1:l(i.averageViewportAdCount,!1)})}</span>
          </dd>
        </div>
        <div class="metric-box">
          <dt class="metric-title">${f(v.totalCpuUsage)}</dt>
          <dd class="metric-value">
            <span>${et(i.totalAdCpuTime)}</span>
          </dd>
        </div>
        <div class="metric-box">
          <dt class="metric-title">${f(v.totalNetworkUsage)}</dt>
          <dd class="metric-value">
            <span>${tt(i.totalAdNetworkBytes)}</span>
          </dd>
        </div>
      </dl>
      <hr class="divider">
      <div class="ad-frames-title">${f(v.adIframesTitle,{PH1:t.adFrames.length})}</div>
      <div class="ad-frames-container">
        <devtools-data-grid striped resize="last" class="ad-frames-data-grid" name=${f(v.adIframes)}>
          <table>
            <tr>
              <th id="elementId" weight="1" sortable>${f(v.elementId)}</th>
              <th id="initialOrigin" weight="2" sortable>${f(v.initialOrigin)}</th>
              <th id="cpuTime" weight="1" sortable type="numeric">${f(v.cpu)}</th>
              <th id="networkBytes" weight="1" sortable type="numeric">${f(v.network)}</th>
            </tr>
            ${t.adFrames.map(n=>ae`
              <tr>
                <td title=${n.elementId}>
                  ${n.elementId?ae`
                        <button class="text-button link-style devtools-link" @click=${n.revealFrame}>
                          ${n.elementId}
                        </button>
                      `:A.nothing}
                </td>
                <td title=${n.initialOrigin}>${n.initialOrigin}</td>
                <td title=${n.cpuTime} data-value=${n.rawCpuTime}>${n.cpuTime}</td>
                <td title=${n.networkBytes} data-value=${n.rawNetworkBytes}>${n.networkBytes}</td>
              </tr>
            `)}
          </table>
        </devtools-data-grid>
      </div>
      <hr class="divider">
      <div class="ad-scripts-title">${f(v.adScriptsTitle,{PH1:t.adScripts.length})}</div>
      <div class="ad-scripts-container">
        <devtools-data-grid striped resize="last" class="ad-scripts-data-grid" name=${f(v.adScripts)}>
          <table>
            <tr>
              <th id="url" weight="1" sortable>${f(v.url)}</th>
            </tr>
            ${Yt(t.adScripts,n=>n.url,n=>ae`
              <tr>
                <td title=${n.url}>
                  ${Qe.Linkifier.Linkifier.renderLinkifiedUrl(n.url,{text:n.url})}
                </td>
              </tr>
            `)}
          </table>
        </devtools-data-grid>
      </div>
      <hr class="divider">
      <div class="settings-title">${f(v.settings)}</div>
      <devtools-checkbox class="setting-container small"
          ${Qt(ne.Settings.Settings.instance().resolve(k.SDKSettings.showAdHighlightsSettingDescriptor))}>
        <div class="setting-text-container">
          <div class="setting-label">${f(v.highlightAds)}</div>
          <div class="setting-explanation">${f(v.highlightsElementsRedDetectedToBe)}</div>
        </div>
      </devtools-checkbox>
      <hr class="divider">
      <div class="footer-text">
        <devtools-icon class="inline-icon" name="info"></devtools-icon>
        &#32;
        <span>
          ${f(v.adDetectionMistakes)}
          &#32;
          <devtools-link class="link devtools-link" href="https://chromium.googlesource.com/chromium/src/+/main/docs/ad_tagging.md" jslogcontext="learn-more">
            ${f(v.learnMore)}
          </devtools-link>
        </span>
      </div>
    </div>
  `,a)},Se=class extends se.Widget.Widget{#e;#t;#o=!1;#r=0;#i;#a=new Map;#n=new Map;#s=new Set;#l=new Set;#d=[];#c=new Set;constructor(e=eo){super({useShadowDom:!0}),this.#i=e,this.#e={viewportAdDensityByArea:0,averageViewportAdDensityByArea:0,viewportAdCount:0,averageViewportAdCount:0,totalAdCpuTime:0,totalAdNetworkBytes:0,updateAdFrames:[],removeAdFrames:[]},this.requestUpdate()}wasShown(){super.wasShown(),this.#g(),k.TargetManager.TargetManager.instance().addModelListener(k.ResourceTreeModel.ResourceTreeModel,k.ResourceTreeModel.Events.PrimaryPageChanged,this.#m,this)}willHide(){this.#p(),k.TargetManager.TargetManager.instance().removeModelListener(k.ResourceTreeModel.ResourceTreeModel,k.ResourceTreeModel.Events.PrimaryPageChanged,this.#m,this),super.willHide()}#g(){this.#o||(this.#o=!0,this.#r++,this.#u(this.#r))}#p(){this.#o=!1,this.#t!==void 0&&(window.clearTimeout(this.#t),this.#t=void 0)}async#u(e){if(!this.#o||this.#r!==e)return;let a=k.TargetManager.TargetManager.instance().primaryPageTarget();if(a){let i=a.adsAgent();if(i){let[s,l]=await Promise.all([i.invoke_getAdMetrics(),i.invoke_getAdScripts()]);if(!this.#o||this.#r!==e)return;let n=!1;s.getError()||(this.#e=s.metrics,this.#h(s.metrics),n=!0),l.getError()||(this.#v(l.newScripts||[]),n=!0),n&&this.requestUpdate()}}this.#o&&this.#r===e&&(this.#t=window.setTimeout(()=>this.#u(e),500))}#h(e){for(let a of e.removeAdFrames||[])this.#a.delete(a),this.#n.delete(a);for(let a of e.updateAdFrames||[]){let i=a.frameId,l={...this.#a.get(i)||{},...a};this.#a.set(i,l)}for(let a of this.#a.keys())!this.#n.has(a)&&!this.#s.has(a)&&(this.#s.add(a),this.#f(a).then(i=>{this.#a.has(a)&&i!==void 0&&this.#n.set(a,i)}).catch(()=>{}).finally(()=>{this.#s.delete(a),this.requestUpdate()}))}#v(e){for(let a of e)this.#l.add(a.scriptId)}async#f(e){let a=k.FrameManager.FrameManager.instance().getFrame(e);if(!a)return;let i=await a.getOwnerDeferredDOMNode();return i&&(await i.resolvePromise())?.getAttribute("id")||null}#m(){this.#e={viewportAdDensityByArea:0,averageViewportAdDensityByArea:0,viewportAdCount:0,averageViewportAdCount:0,totalAdCpuTime:0,totalAdNetworkBytes:0,updateAdFrames:[],removeAdFrames:[]},this.#a.clear(),this.#n.clear(),this.#s.clear(),this.#l.clear(),this.#d.length=0,this.#c.clear(),this.requestUpdate()}performUpdate(){let a=k.TargetManager.TargetManager.instance().primaryPageTarget()?.model(k.DebuggerModel.DebuggerModel),i=[];for(let[l,n]of this.#a){let u=this.#n.has(l)?this.#n.get(l)||f(v.unnamed):"",w=y=>{y.preventDefault(),y.stopPropagation();let O=k.FrameManager.FrameManager.instance().getFrame(l);O&&ne.Revealer.reveal(O)};i.push({elementId:u,initialOrigin:n.initialOrigin||"",cpuTime:et(n.cpuTime),rawCpuTime:n.cpuTime??-1,networkBytes:tt(n.networkBytes),rawNetworkBytes:n.networkBytes??-1,revealFrame:w})}for(let l of this.#l){let n=a?.scriptForId(l);if(!n||(this.#l.delete(l),n.isInlineScript()||n.isContentScript()||!n.sourceURL))continue;let u=n.sourceURL;this.#c.has(u)||(this.#c.add(u),this.#d.push({url:u}))}let s={metrics:this.#e,adFrames:i,adScripts:this.#d};this.#i(s,void 0,this.contentElement)}};var st={};C(st,{BackForwardCacheView:()=>Ce});import"../../../ui/components/expandable_list/expandable_list.js";import"../../../ui/components/report_view/report_view.js";import"../../../ui/legacy/legacy.js";import"../../../ui/kit/kit.js";import*as at from"../../../core/common/common.js";import*as Re from"../../../core/i18n/i18n.js";import*as d from"../../../core/sdk/sdk.js";import*as U from"../../../generated/protocol.js";import*as it from"../../../ui/components/buttons/buttons.js";import*as nt from"../../../ui/legacy/components/utils/utils.js";import*as Y from"../../../ui/legacy/legacy.js";import{html as h,nothing as M,render as oo}from"../../../ui/lit/lit.js";import*as R from"../../../ui/visual_logging/visual_logging.js";import*as b from"../../../core/i18n/i18n.js";var o={notMainFrame:"Navigation happened in a frame other than the main frame.",backForwardCacheDisabled:"Back/forward cache is disabled by flags. Visit chrome://flags/#back-forward-cache to enable it locally on this device.",relatedActiveContentsExist:"The page was opened using '`window.open()`' and another tab has a reference to it, or the page opened a window.",HTTPStatusNotOK:"Only pages with a status code of 2XX can be cached.",schemeNotHTTPOrHTTPS:"Only pages whose URL scheme is HTTP / HTTPS can be cached.",loading:"The page did not finish loading before navigating away.",wasGrantedMediaAccess:"Pages that have granted access to record video or audio are not currently eligible for back/forward cache.",HTTPMethodNotGET:"Only pages loaded via a GET request are eligible for back/forward cache.",subframeIsNavigating:"An iframe on the page started a navigation that did not complete.",timeout:"The page exceeded the maximum time in back/forward cache and was expired.",cacheLimit:"The page was evicted from the cache to allow another page to be cached.",JavaScriptExecution:"Chrome detected an attempt to execute JavaScript while in the cache.",rendererProcessKilled:"The renderer process for the page in back/forward cache was killed.",rendererProcessCrashed:"The renderer process for the page in back/forward cache crashed.",grantedMediaStreamAccess:"Pages that have granted media stream access are not currently eligible for back/forward cache.",cacheFlushed:"The cache was intentionally cleared.",serviceWorkerVersionActivation:"The page was evicted from back/forward cache due to a service worker activation.",sessionRestored:"Chrome restarted and cleared the back/forward cache entries.",serviceWorkerPostMessage:"A service worker attempted to send the page in back/forward cache a `MessageEvent`.",enteredBackForwardCacheBeforeServiceWorkerHostAdded:"A service worker was activated while the page was in back/forward cache.",serviceWorkerClaim:"The page was claimed by a service worker while it is in back/forward cache.",haveInnerContents:"Pages that have certain kinds of embedded content (e.g. PDFs) are not currently eligible for back/forward cache.",timeoutPuttingInCache:"The page timed out entering back/forward cache (likely due to long-running pagehide handlers).",backForwardCacheDisabledByLowMemory:"Back/forward cache is disabled due to insufficient memory.",backForwardCacheDisabledByCommandLine:"Back/forward cache is disabled by the command line.",networkRequestDatapipeDrainedAsBytesConsumer:"Pages that have inflight fetch() or XHR are not currently eligible for back/forward cache.",networkRequestRedirected:"The page was evicted from back/forward cache because an active network request involved a redirect.",networkRequestTimeout:"The page was evicted from the cache because a network connection was open too long. Chrome limits the amount of time that a page may receive data while cached.",networkExceedsBufferLimit:"The page was evicted from the cache because an active network connection received too much data. Chrome limits the amount of data that a page may receive while cached.",navigationCancelledWhileRestoring:"Navigation was cancelled before the page could be restored from back/forward cache.",backForwardCacheDisabledForPrerender:"Back/forward cache is disabled for prerenderer.",userAgentOverrideDiffers:"Browser has changed the user agent override header.",foregroundCacheLimit:"The page was evicted from the cache to allow another page to be cached.",backForwardCacheDisabledForDelegate:"Back/forward cache is not supported by delegate.",unloadHandlerExistsInMainFrame:"The page has an unload handler in the main frame.",unloadHandlerExistsInSubFrame:"The page has an unload handler in a sub frame.",serviceWorkerUnregistration:"ServiceWorker was unregistered while a page was in back/forward cache.",noResponseHead:"Pages that do not have a valid response head cannot enter back/forward cache.",cacheControlNoStore:"Pages with cache-control:no-store header cannot enter back/forward cache.",ineligibleAPI:"Ineligible APIs were used.",internalError:"Internal error.",webSocket:"Pages with WebSocket cannot enter back/forward cache.",webTransport:"Pages with WebTransport cannot enter back/forward cache.",webRTC:"Pages with WebRTC cannot enter back/forward cache.",mainResourceHasCacheControlNoStore:"Pages whose main resource has cache-control:no-store cannot enter back/forward cache.",mainResourceHasCacheControlNoCache:"Pages whose main resource has cache-control:no-cache cannot enter back/forward cache.",subresourceHasCacheControlNoStore:"Pages whose subresource has cache-control:no-store cannot enter back/forward cache.",subresourceHasCacheControlNoCache:"Pages whose subresource has cache-control:no-cache cannot enter back/forward cache.",containsPlugins:"Pages containing plugins are not currently eligible for back/forward cache.",documentLoaded:"The document did not finish loading before navigating away.",dedicatedWorkerOrWorklet:"Pages that use a dedicated worker or worklet are not currently eligible for back/forward cache.",outstandingNetworkRequestOthers:"Pages with an in-flight network request are not currently eligible for back/forward cache.",outstandingIndexedDBTransaction:"Page with ongoing indexed DB transactions are not currently eligible for back/forward cache.",requestedNotificationsPermission:"Pages that have requested notifications permissions are not currently eligible for back/forward cache.",requestedMIDIPermission:"Pages that have requested MIDI permissions are not currently eligible for back/forward cache.",requestedAudioCapturePermission:"Pages that have requested audio capture permissions are not currently eligible for back/forward cache.",requestedVideoCapturePermission:"Pages that have requested video capture permissions are not currently eligible for back/forward cache.",requestedBackForwardCacheBlockedSensors:"Pages that have requested sensor permissions are not currently eligible for back/forward cache.",requestedBackgroundWorkPermission:"Pages that have requested background sync or fetch permissions are not currently eligible for back/forward cache.",broadcastChannel:"The page cannot be cached because it has a BroadcastChannel instance with registered listeners.",indexedDBConnection:"Pages that have an open IndexedDB connection are not currently eligible for back/forward cache.",webXR:"Pages that use WebXR are not currently eligible for back/forward cache.",sharedWorker:"Pages that use SharedWorker are not currently eligible for back/forward cache.",sharedWorkerMessage:"The page was evicted from the cache because it received a message from a SharedWorker",webLocks:"Pages that use WebLocks are not currently eligible for back/forward cache.",webHID:"Pages that use WebHID are not currently eligible for back/forward cache.",webShare:"Pages that use WebShare are not currently eligible for back/forwad cache.",requestedStorageAccessGrant:"Pages that have requested storage access are not currently eligible for back/forward cache.",webNfc:"Pages that use WebNfc are not currently eligible for back/forwad cache.",outstandingNetworkRequestFetch:"Pages with an in-flight fetch network request are not currently eligible for back/forward cache.",outstandingNetworkRequestXHR:"Pages with an in-flight XHR network request are not currently eligible for back/forward cache.",appBanner:"Pages that requested an AppBanner are not currently eligible for back/forward cache.",printing:"Pages that show Printing UI are not currently eligible for back/forward cache.",webDatabase:"Pages that use WebDatabase are not currently eligible for back/forward cache.",pictureInPicture:"Pages that use Picture-in-Picture are not currently eligible for back/forward cache.",speechRecognizer:"Pages that use SpeechRecognizer are not currently eligible for back/forward cache.",idleManager:"Pages that use IdleManager are not currently eligible for back/forward cache.",paymentManager:"Pages that use PaymentManager are not currently eligible for back/forward cache.",speechSynthesis:"Pages that use SpeechSynthesis are not currently eligible for back/forward cache.",keyboardLock:"Pages that use Keyboard lock are not currently eligible for back/forward cache.",webOTPService:"Pages that use WebOTPService are not currently eligible for bfcache.",outstandingNetworkRequestDirectSocket:"Pages with an in-flight network request are not currently eligible for back/forward cache.",injectedJavascript:"Pages that `JavaScript` is injected into by extensions are not currently eligible for back/forward cache.",injectedStyleSheet:"Pages that a `StyleSheet` is injected into by extensions are not currently eligible for back/forward cache.",contentDiscarded:"Undefined",contentSecurityHandler:"Pages that use SecurityHandler are not eligible for back/forward cache.",contentWebAuthenticationAPI:"Pages that use WebAuthetication API are not eligible for back/forward cache.",contentFileChooser:"Pages that use FileChooser API are not eligible for back/forward cache.",contentSerial:"Pages that use Serial API are not eligible for back/forward cache.",contentFileSystemAccess:"Pages that use File System Access API are not eligible for back/forward cache.",contentMediaDevicesDispatcherHost:"Pages that use Media Device Dispatcher are not eligible for back/forward cache.",contentWebBluetooth:"Pages that use WebBluetooth API are not eligible for back/forward cache.",contentWebUSB:"Pages that use WebUSB API are not eligible for back/forward cache.",contentMediaSession:"Pages that use MediaSession API and set a playback state are not eligible for back/forward cache.",contentMediaSessionService:"Pages that use MediaSession API and set action handlers are not eligible for back/forward cache.",contentMediaPlay:"A media player was playing upon navigating away.",contentScreenReader:"Back/forward cache is disabled due to screen reader.",embedderPopupBlockerTabHelper:"Popup blocker was present upon navigating away.",embedderSafeBrowsingTriggeredPopupBlocker:"Safe Browsing considered this page to be abusive and blocked popup.",embedderSafeBrowsingThreatDetails:"Safe Browsing details were shown upon navigating away.",embedderAppBannerManager:"App Banner was present upon navigating away.",embedderDomDistillerViewerSource:"DOM Distiller Viewer was present upon navigating away.",embedderDomDistillerSelfDeletingRequestDelegate:"DOM distillation was in progress upon navigating away.",embedderOomInterventionTabHelper:"Out-Of-Memory Intervention bar was present upon navigating away.",embedderOfflinePage:"The offline page was shown upon navigating away.",embedderChromePasswordManagerClientBindCredentialManager:"Chrome Password Manager was present upon navigating away.",embedderPermissionRequestManager:"There were permission requests upon navigating away.",embedderModalDialog:"Modal dialog such as form resubmission or http password dialog was shown for the page upon navigating away.",embedderExtensions:"Back/forward cache is disabled due to extensions.",embedderExtensionMessaging:"Back/forward cache is disabled due to extensions using messaging API.",embedderExtensionMessagingForOpenPort:"Extensions with long-lived connection should close the connection before entering back/forward cache.",embedderExtensionSentMessageToCachedFrame:"Extensions with long-lived connection attempted to send messages to frames in back/forward cache.",errorDocument:"Back/forward cache is disabled due to a document error.",fencedFramesEmbedder:"Pages using FencedFrames cannot be stored in bfcache.",keepaliveRequest:"Back/forward cache is disabled due to a keepalive request.",jsNetworkRequestReceivedCacheControlNoStoreResource:"Back/forward cache is disabled because some JavaScript network request received resource with `Cache-Control: no-store` header.",indexedDBEvent:"Back/forward cache is disabled due to an IndexedDB event.",cookieDisabled:"Back/forward cache is disabled because cookies are disabled on a page that uses `Cache-Control: no-store`.",webRTCUsedWithCCNS:"Back/forward cache is disabled because WebRTC has been used.",webTransportUsedWithCCNS:"Back/forward cache is disabled because WebTransport has been used.",webSocketUsedWithCCNS:"Back/forward cache is disabled because WebSocket has been used."},to=b.i18n.registerUIStrings("panels/application/components/BackForwardCacheStrings.ts",o),r=b.i18n.getLazilyComputedLocalizedString.bind(void 0,to),Te={NotPrimaryMainFrame:{name:r(o.notMainFrame)},BackForwardCacheDisabled:{name:r(o.backForwardCacheDisabled)},RelatedActiveContentsExist:{name:r(o.relatedActiveContentsExist)},HTTPStatusNotOK:{name:r(o.HTTPStatusNotOK)},SchemeNotHTTPOrHTTPS:{name:r(o.schemeNotHTTPOrHTTPS)},Loading:{name:r(o.loading)},WasGrantedMediaAccess:{name:r(o.wasGrantedMediaAccess)},HTTPMethodNotGET:{name:r(o.HTTPMethodNotGET)},SubframeIsNavigating:{name:r(o.subframeIsNavigating)},Timeout:{name:r(o.timeout)},CacheLimit:{name:r(o.cacheLimit)},JavaScriptExecution:{name:r(o.JavaScriptExecution)},RendererProcessKilled:{name:r(o.rendererProcessKilled)},RendererProcessCrashed:{name:r(o.rendererProcessCrashed)},GrantedMediaStreamAccess:{name:r(o.grantedMediaStreamAccess)},CacheFlushed:{name:r(o.cacheFlushed)},ServiceWorkerVersionActivation:{name:r(o.serviceWorkerVersionActivation)},SessionRestored:{name:r(o.sessionRestored)},ServiceWorkerPostMessage:{name:r(o.serviceWorkerPostMessage)},EnteredBackForwardCacheBeforeServiceWorkerHostAdded:{name:r(o.enteredBackForwardCacheBeforeServiceWorkerHostAdded)},ServiceWorkerClaim:{name:r(o.serviceWorkerClaim)},HaveInnerContents:{name:r(o.haveInnerContents)},TimeoutPuttingInCache:{name:r(o.timeoutPuttingInCache)},BackForwardCacheDisabledByLowMemory:{name:r(o.backForwardCacheDisabledByLowMemory)},BackForwardCacheDisabledByCommandLine:{name:r(o.backForwardCacheDisabledByCommandLine)},NetworkRequestDatapipeDrainedAsBytesConsumer:{name:r(o.networkRequestDatapipeDrainedAsBytesConsumer)},NetworkRequestRedirected:{name:r(o.networkRequestRedirected)},NetworkRequestTimeout:{name:r(o.networkRequestTimeout)},NetworkExceedsBufferLimit:{name:r(o.networkExceedsBufferLimit)},NavigationCancelledWhileRestoring:{name:r(o.navigationCancelledWhileRestoring)},BackForwardCacheDisabledForPrerender:{name:r(o.backForwardCacheDisabledForPrerender)},UserAgentOverrideDiffers:{name:r(o.userAgentOverrideDiffers)},ForegroundCacheLimit:{name:r(o.foregroundCacheLimit)},BackForwardCacheDisabledForDelegate:{name:r(o.backForwardCacheDisabledForDelegate)},UnloadHandlerExistsInMainFrame:{name:r(o.unloadHandlerExistsInMainFrame)},UnloadHandlerExistsInSubFrame:{name:r(o.unloadHandlerExistsInSubFrame)},ServiceWorkerUnregistration:{name:r(o.serviceWorkerUnregistration)},NoResponseHead:{name:r(o.noResponseHead)},CacheControlNoStore:{name:r(o.cacheControlNoStore)},CacheControlNoStoreCookieModified:{name:r(o.cacheControlNoStore)},CacheControlNoStoreHTTPOnlyCookieModified:{name:r(o.cacheControlNoStore)},DisableForRenderFrameHostCalled:{name:r(o.ineligibleAPI)},BlocklistedFeatures:{name:r(o.ineligibleAPI)},SchedulerTrackedFeatureUsed:{name:r(o.ineligibleAPI)},DomainNotAllowed:{name:r(o.internalError)},ConflictingBrowsingInstance:{name:r(o.internalError)},NotMostRecentNavigationEntry:{name:r(o.internalError)},IgnoreEventAndEvict:{name:r(o.internalError)},BrowsingInstanceNotSwapped:{name:r(o.internalError)},ActivationNavigationsDisallowedForBug1234857:{name:r(o.internalError)},Unknown:{name:r(o.internalError)},RenderFrameHostReused_SameSite:{name:r(o.internalError)},RenderFrameHostReused_CrossSite:{name:r(o.internalError)},WebSocket:{name:r(o.webSocket)},WebTransport:{name:r(o.webTransport)},WebRTC:{name:r(o.webRTC)},MainResourceHasCacheControlNoStore:{name:r(o.mainResourceHasCacheControlNoStore)},MainResourceHasCacheControlNoCache:{name:r(o.mainResourceHasCacheControlNoCache)},SubresourceHasCacheControlNoStore:{name:r(o.subresourceHasCacheControlNoStore)},SubresourceHasCacheControlNoCache:{name:r(o.subresourceHasCacheControlNoCache)},ContainsPlugins:{name:r(o.containsPlugins)},DocumentLoaded:{name:r(o.documentLoaded)},DedicatedWorkerOrWorklet:{name:r(o.dedicatedWorkerOrWorklet)},OutstandingNetworkRequestOthers:{name:r(o.outstandingNetworkRequestOthers)},OutstandingIndexedDBTransaction:{name:r(o.outstandingIndexedDBTransaction)},RequestedNotificationsPermission:{name:r(o.requestedNotificationsPermission)},RequestedMIDIPermission:{name:r(o.requestedMIDIPermission)},RequestedAudioCapturePermission:{name:r(o.requestedAudioCapturePermission)},RequestedVideoCapturePermission:{name:r(o.requestedVideoCapturePermission)},RequestedBackForwardCacheBlockedSensors:{name:r(o.requestedBackForwardCacheBlockedSensors)},RequestedBackgroundWorkPermission:{name:r(o.requestedBackgroundWorkPermission)},BroadcastChannel:{name:r(o.broadcastChannel)},IndexedDBConnection:{name:r(o.indexedDBConnection)},WebXR:{name:r(o.webXR)},SharedWorker:{name:r(o.sharedWorker)},SharedWorkerMessage:{name:r(o.sharedWorkerMessage)},WebLocks:{name:r(o.webLocks)},WebHID:{name:r(o.webHID)},WebShare:{name:r(o.webShare)},RequestedStorageAccessGrant:{name:r(o.requestedStorageAccessGrant)},WebNfc:{name:r(o.webNfc)},OutstandingNetworkRequestFetch:{name:r(o.outstandingNetworkRequestFetch)},OutstandingNetworkRequestXHR:{name:r(o.outstandingNetworkRequestXHR)},AppBanner:{name:r(o.appBanner)},Printing:{name:r(o.printing)},WebDatabase:{name:r(o.webDatabase)},PictureInPicture:{name:r(o.pictureInPicture)},SpeechRecognizer:{name:r(o.speechRecognizer)},IdleManager:{name:r(o.idleManager)},PaymentManager:{name:r(o.paymentManager)},SpeechSynthesis:{name:r(o.speechSynthesis)},KeyboardLock:{name:r(o.keyboardLock)},WebOTPService:{name:r(o.webOTPService)},OutstandingNetworkRequestDirectSocket:{name:r(o.outstandingNetworkRequestDirectSocket)},InjectedJavascript:{name:r(o.injectedJavascript)},InjectedStyleSheet:{name:r(o.injectedStyleSheet)},Dummy:{name:r(o.internalError)},ContentDiscarded:{name:r(o.contentDiscarded)},ContentSecurityHandler:{name:r(o.contentSecurityHandler)},ContentWebAuthenticationAPI:{name:r(o.contentWebAuthenticationAPI)},ContentFileChooser:{name:r(o.contentFileChooser)},ContentSerial:{name:r(o.contentSerial)},ContentFileSystemAccess:{name:r(o.contentFileSystemAccess)},ContentMediaDevicesDispatcherHost:{name:r(o.contentMediaDevicesDispatcherHost)},ContentWebBluetooth:{name:r(o.contentWebBluetooth)},ContentWebUSB:{name:r(o.contentWebUSB)},ContentMediaSession:{name:r(o.contentMediaSession)},ContentMediaSessionService:{name:r(o.contentMediaSessionService)},ContentMediaPlay:{name:r(o.contentMediaPlay)},ContentScreenReader:{name:r(o.contentScreenReader)},EmbedderPopupBlockerTabHelper:{name:r(o.embedderPopupBlockerTabHelper)},EmbedderSafeBrowsingTriggeredPopupBlocker:{name:r(o.embedderSafeBrowsingTriggeredPopupBlocker)},EmbedderSafeBrowsingThreatDetails:{name:r(o.embedderSafeBrowsingThreatDetails)},EmbedderAppBannerManager:{name:r(o.embedderAppBannerManager)},EmbedderDomDistillerViewerSource:{name:r(o.embedderDomDistillerViewerSource)},EmbedderDomDistillerSelfDeletingRequestDelegate:{name:r(o.embedderDomDistillerSelfDeletingRequestDelegate)},EmbedderOomInterventionTabHelper:{name:r(o.embedderOomInterventionTabHelper)},EmbedderOfflinePage:{name:r(o.embedderOfflinePage)},EmbedderChromePasswordManagerClientBindCredentialManager:{name:r(o.embedderChromePasswordManagerClientBindCredentialManager)},EmbedderPermissionRequestManager:{name:r(o.embedderPermissionRequestManager)},EmbedderModalDialog:{name:r(o.embedderModalDialog)},EmbedderExtensions:{name:r(o.embedderExtensions)},EmbedderExtensionMessaging:{name:r(o.embedderExtensionMessaging)},EmbedderExtensionMessagingForOpenPort:{name:r(o.embedderExtensionMessagingForOpenPort)},EmbedderExtensionSentMessageToCachedFrame:{name:r(o.embedderExtensionSentMessageToCachedFrame)},ErrorDocument:{name:r(o.errorDocument)},FencedFramesEmbedder:{name:r(o.fencedFramesEmbedder)},KeepaliveRequest:{name:r(o.keepaliveRequest)},JsNetworkRequestReceivedCacheControlNoStoreResource:{name:r(o.jsNetworkRequestReceivedCacheControlNoStoreResource)},IndexedDBEvent:{name:r(o.indexedDBEvent)},CookieDisabled:{name:r(o.cookieDisabled)},WebRTCUsedWithCCNS:{name:r(o.webRTCUsedWithCCNS)},WebTransportUsedWithCCNS:{name:r(o.webTransportUsedWithCCNS)},WebSocketUsedWithCCNS:{name:r(o.webSocketUsedWithCCNS)},HTTPAuthRequired:{name:b.i18n.lockedLazyString("HTTPAuthRequired")},CookieFlushed:{name:b.i18n.lockedLazyString("CookieFlushed")},SmartCard:{name:b.i18n.lockedLazyString("SmartCard")},LiveMediaStreamTrack:{name:b.i18n.lockedLazyString("LiveMediaStreamTrack")},UnloadHandler:{name:b.i18n.lockedLazyString("UnloadHandler")},ParserAborted:{name:b.i18n.lockedLazyString("ParserAborted")},BroadcastChannelOnMessage:{name:b.i18n.lockedLazyString("BroadcastChannelOnMessage")},RequestedByWebViewClient:{name:b.i18n.lockedLazyString("RequestedByWebViewClient")},PostMessageByWebViewClient:{name:b.i18n.lockedLazyString("PostMessageByWebViewClient")},WebViewSettingsChanged:{name:b.i18n.lockedLazyString("WebViewSettingsChanged")},WebViewJavaScriptObjectChanged:{name:b.i18n.lockedLazyString("WebViewJavaScriptObjectChanged")},WebViewMessageListenerInjected:{name:b.i18n.lockedLazyString("WebViewMessageListenerInjected")},WebViewSafeBrowsingAllowlistChanged:{name:b.i18n.lockedLazyString("WebViewSafeBrowsingAllowlistChanged")},WebViewDocumentStartJavascriptChanged:{name:b.i18n.lockedLazyString("WebViewDocumentStartJavascriptChanged")},CacheControlNoStoreDeviceBoundSessionTerminated:{name:r(o.cacheControlNoStore)},CacheLimitPrunedOnModerateMemoryPressure:{name:b.i18n.lockedLazyString("CacheLimitPrunedOnModerateMemoryPressure")},CacheLimitPrunedOnCriticalMemoryPressure:{name:b.i18n.lockedLazyString("CacheLimitPrunedOnCriticalMemoryPressure")}};var rt=`:host{overflow:auto}devtools-report-value{overflow:hidden}.inline-icon{vertical-align:sub}.gray-text{color:var(--sys-color-token-subtle);margin:0 0 5px var(--sys-size-17);display:flex;flex-direction:row;align-items:center;flex:auto;overflow-wrap:break-word;overflow:hidden;grid-column-start:span 2}.details-list{margin-left:var(--sys-size-17);grid-column-start:span 2}.help-outline-icon{margin:0 var(--sys-size-2)}.circled-exclamation-icon{margin-right:10px;flex-shrink:0}.status{margin-right:11px;flex-shrink:0}.report-line{grid-column-start:span 2;display:flex;align-items:center;margin:0 30px;line-height:26px}.report-key{color:var(--sys-color-token-subtle);min-width:auto;overflow-wrap:break-word;align-self:start}.report-value{padding:0 var(--sys-size-4);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.link,
.devtools-link{color:var(--sys-color-primary);text-decoration:underline;cursor:pointer;outline-offset:var(--sys-size-2)}devtools-report-value:has(devtools-tree-outline){margin-left:var(--sys-size-7)}.cache-status-section:focus-visible{outline:0}.tree-outline li .selection{margin-left:-5px}@media (forced-colors: active){.link,
  .devtools-link{color:linktext;text-decoration-color:linktext}}
/*# sourceURL=${import.meta.resolve("./backForwardCacheView.css")} */`;var c={mainFrame:"Main Frame",backForwardCacheTitle:"Back/forward cache",unavailable:"unavailable",url:"URL",unknown:"Unknown Status",normalNavigation:"Not served from back/forward cache: to trigger back/forward cache, use Chrome’s back/forward buttons, or use the test button below to automatically navigate away and back.",restoredFromBFCache:"Successfully served from back/forward cache.",pageSupportNeeded:"Actionable",testCompleted:"Back/forward cache test completed.",pageSupportNeededExplanation:"These reasons are actionable i.e. they can be cleaned up to make the page eligible for back/forward cache.",circumstantial:"Not Actionable",circumstantialExplanation:"These reasons are not actionable i.e. caching was prevented by something outside of the direct control of the page.",supportPending:"Pending Support",runTest:"Test back/forward cache",runningTest:"Running test",learnMore:"Learn more: back/forward cache eligibility",neverUseUnload:"Learn more: Never use unload handler",supportPendingExplanation:"Chrome support for these reasons is pending i.e. they will not prevent the page from being eligible for back/forward cache in a future version of Chrome.",blockingExtensionId:"Extension id: ",framesTitle:"Frames",issuesInSingleFrame:"{n, plural, =1 {# issue found in 1 frame.} other {# issues found in 1 frame.}}",issuesInMultipleFrames:"{n, plural, =1 {# issue found in {m} frames.} other {# issues found in {m} frames.}}",framesPerIssue:"{n, plural, =1 {# frame} other {# frames}}",blankURLTitle:"Blank URL [{PH1}]",filesPerIssue:"{n, plural, =1 {# file} other {# files}}"},ro=Re.i18n.registerUIStrings("panels/application/components/BackForwardCacheView.ts",c),m=Re.i18n.getLocalizedString.bind(void 0,ro),{widget:ao}=Y.Widget;function io(t,e,a,i,s){if(!t)return h`
      <devtools-report-key>
        ${m(c.mainFrame)}
      </devtools-report-key>
      <devtools-report-value>
        ${m(c.unavailable)}
      </devtools-report-value>`;let l=i==="Running",n=at.ParsedURL.schemeIs(t.url,"devtools:");return h`
    ${so(t.backForwardCacheDetails.restoredFromCache)}
    <devtools-report-key>${m(c.url)}</devtools-report-key>
    <devtools-report-value>${t.url}</devtools-report-value>
    ${no(e)}
    <devtools-report-section>
      <devtools-button
        aria-label=${m(c.runTest)}
        .disabled=${l||n}
        .spinner=${l}
        .variant=${it.Button.Variant.PRIMARY}
        @click=${s}
        jslog=${R.action("back-forward-cache.run-test").track({click:!0})}>
        ${l?h`
          ${m(c.runningTest)}`:`
          ${m(c.runTest)}
        `}
      </devtools-button>
    </devtools-report-section>
    <devtools-report-divider>
    </devtools-report-divider>
    ${lo(t.backForwardCacheDetails.explanations,t.backForwardCacheDetails.explanationsTree,a)}
    <devtools-report-section>
      <devtools-link href="https://web.dev/bfcache/" class="link"
      jslogcontext="learn-more.eligibility">
        ${m(c.learnMore)}
      </devtools-link>
    </devtools-report-section>`}function no(t){if(!t||t.frameCount===0&&t.issueCount===0)return M;function e(i){return h`
      <li role="treeitem" class="text-ellipsis">
        ${i.iconName?h`
          <devtools-icon class="inline-icon extra-large" .name=${i.iconName} style="margin-bottom: -3px;">
          </devtools-icon>
        `:M}
        ${i.text}
        ${i.children?.length?h`
          <ul role="group">
            ${i.children.map(s=>e(s))}
          </ul>`:M}
      </li>`}let a="";return t.frameCount===1?a=m(c.issuesInSingleFrame,{n:t.issueCount}):a=m(c.issuesInMultipleFrames,{n:t.issueCount,m:t.frameCount}),h`
    <devtools-report-key jslog=${R.section("frames")}>${m(c.framesTitle)}</devtools-report-key>
    <devtools-report-value>
      <devtools-tree .template=${h`
        <ul role="tree">
          <li role="treeitem" class="text-ellipsis">
            ${a}
            <ul role="group">
              ${e(t.node)}
            </ul>
          </li>
        </ul>
      `}>
      </devtools-tree>
    </devtools-report-value>`}function so(t){switch(t){case!0:return h`
        <devtools-report-section autofocus tabindex="-1">
          <div class="status extra-large">
            <devtools-icon class="inline-icon extra-large" name="check-circle" style="color: var(--icon-checkmark-green);">
            </devtools-icon>
          </div>
          ${m(c.restoredFromBFCache)}
        </devtools-report-section>`;case!1:return h`
        <devtools-report-section autofocus tabindex="-1">
          <div class="status">
            <devtools-icon class="inline-icon extra-large" name="clear">
            </devtools-icon>
          </div>
          ${m(c.normalNavigation)}
        </devtools-report-section>`}return h`
    <devtools-report-section autofocus tabindex="-1">
      ${m(c.unknown)}
    </devtools-report-section>`}function lo(t,e,a){if(t.length===0)return M;let i=t.filter(n=>n.type===U.Page.BackForwardCacheNotRestoredReasonType.PageSupportNeeded),s=t.filter(n=>n.type===U.Page.BackForwardCacheNotRestoredReasonType.SupportPending),l=t.filter(n=>n.type===U.Page.BackForwardCacheNotRestoredReasonType.Circumstantial);return h`
    ${Pe(m(c.pageSupportNeeded),m(c.pageSupportNeededExplanation),i,a)}
    ${Pe(m(c.supportPending),m(c.supportPendingExplanation),s,a)}
    ${Pe(m(c.circumstantial),m(c.circumstantialExplanation),l,a)}`}function Pe(t,e,a,i){return h`
    ${a.length>0?h`
      <devtools-report-section-header>
        ${t}
        <div class="help-outline-icon">
          <devtools-icon class="inline-icon medium" name="help" title=${e}>
          </devtools-icon>
        </div>
      </devtools-report-section-header>
      ${a.map(s=>po(s,i.get(s.reason)))}
    `:M}`}function co(t){if(t.reason===U.Page.BackForwardCacheNotRestoredReason.EmbedderExtensionSentMessageToCachedFrame&&t.context){let e="chrome://extensions/?id="+t.context;return h`${m(c.blockingExtensionId)}
      <devtools-link .href=${e} allow-privileged>${t.context}</devtools-link>`}return M}function uo(t){if(t===void 0||t.length===0)return M;let e=[h`<div>${m(c.framesPerIssue,{n:t.length})}</div>`];return e.push(...t.map(a=>h`<div class="text-ellipsis" title=${a}
    jslog=${R.treeItem().track({resize:!0})}>${a}</div>`)),h`
      <div class="details-list"
      jslog=${R.tree("frames-per-issue")}>
        <devtools-expandable-list .data=${{rows:e,title:m(c.framesPerIssue,{n:t.length})}}
        jslog=${R.treeItem().track({resize:!0})}></devtools-expandable-list>
      </div>
    `}function mo(t){return t.reason===U.Page.BackForwardCacheNotRestoredReason.UnloadHandlerExistsInMainFrame||t.reason===U.Page.BackForwardCacheNotRestoredReason.UnloadHandlerExistsInSubFrame?h`
        <devtools-link href="https://web.dev/bfcache/#never-use-the-unload-event" class="link"
        jslogContext=${"learn-more.never-use-unload"}>
          ${m(c.neverUseUnload)}
        </devtools-link>`:M}function go(t){if(t===void 0||t.length===0)return M;let e=50,a=[h`<div>${m(c.filesPerIssue,{n:t.length})}</div>`];return a.push(...t.map(i=>h`
          ${ao(nt.Linkifier.ScriptLocationLink,{sourceURL:i.url,lineNumber:i.lineNumber,options:{columnNumber:i.columnNumber,showColumnNumber:!0,maxLength:e}})}`)),h`
      <div class="details-list">
        <devtools-expandable-list .data=${{rows:a}}></devtools-expandable-list>
      </div>
    `}function po(t,e){return h`
    <devtools-report-section>
      ${t.reason in Te?h`
          <div class="circled-exclamation-icon">
            <devtools-icon class="inline-icon medium" style="color: var(--icon-warning)" name="warning">
            </devtools-icon>
          </div>
          <div>
            ${Te[t.reason].name()}
            ${mo(t)}
            ${co(t)}
          </div>`:M}
    </devtools-report-section>
    <div class="gray-text">
      ${t.reason}
    </div>
    ${go(t.details)}
    ${uo(e)}`}var ho=(t,e,a)=>{oo(h`
    <style>${rt}</style>
    <devtools-report .data=${{reportTitle:m(c.backForwardCacheTitle)}} jslog=${R.pane("back-forward-cache")}>

      ${io(t.frame,t.frameTreeData,t.reasonToFramesMap,t.screenStatus,t.navigateAwayAndBack)}
    </devtools-report>
  `,a)},Ce=class extends Y.Widget.Widget{#e="Result";#t=0;#o;constructor(e=ho){super({useShadowDom:!0,delegatesFocus:!0}),this.#o=e}wasShown(){super.wasShown(),d.TargetManager.TargetManager.instance().addModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.PrimaryPageChanged,this.requestUpdate,this),d.TargetManager.TargetManager.instance().addModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.BackForwardCacheDetailsUpdated,this.requestUpdate,this),this.requestUpdate()}willHide(){d.TargetManager.TargetManager.instance().removeModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.PrimaryPageChanged,this.requestUpdate,this),d.TargetManager.TargetManager.instance().removeModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.BackForwardCacheDetailsUpdated,this.requestUpdate,this),super.willHide()}#r(){return d.TargetManager.TargetManager.instance().primaryPageTarget()?.model(d.ResourceTreeModel.ResourceTreeModel)||null}#i(){return this.#r()?.mainFrame||null}async performUpdate(){let e=new Map,a=this.#i(),i=a?.backForwardCacheDetails?.explanationsTree;i&&this.#c(i,{blankCount:1},e);let s=this.#d(i,{blankCount:1});s.node.iconName="frame";let l={frame:a,frameTreeData:s,reasonToFramesMap:e,screenStatus:this.#e,navigateAwayAndBack:this.#l.bind(this)};this.#o(l,void 0,this.contentElement)}#a(){d.TargetManager.TargetManager.instance().removeModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.FrameNavigated,this.#a,this),this.#e="Result",this.requestUpdate(),this.updateComplete.then(()=>{Y.ARIAUtils.LiveAnnouncer.alert(m(c.testCompleted)),this.contentElement.focus()})}async#n(){d.TargetManager.TargetManager.instance().removeModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.FrameNavigated,this.#n,this),await this.#s(50)}async#s(e){let i=d.TargetManager.TargetManager.instance().primaryPageTarget()?.model(d.ResourceTreeModel.ResourceTreeModel),s=await i?.navigationHistory();!i||!s||(s.currentIndex===this.#t?window.setTimeout(this.#s.bind(this,e*2),e):(d.TargetManager.TargetManager.instance().addModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.FrameNavigated,this.#a,this),i.navigateToHistoryEntry(s.entries[s.currentIndex-1])))}async#l(){let a=d.TargetManager.TargetManager.instance().primaryPageTarget()?.model(d.ResourceTreeModel.ResourceTreeModel),i=await a?.navigationHistory();!a||!i||(this.#t=i.currentIndex,this.#e="Running",this.requestUpdate(),d.TargetManager.TargetManager.instance().addModelListener(d.ResourceTreeModel.ResourceTreeModel,d.ResourceTreeModel.Events.FrameNavigated,this.#n,this),a.navigate("chrome://terms"))}#d(e,a){if(!e)return{node:{text:""},frameCount:0,issueCount:0};let i=1,s=0,l=[],n="";e.url.length?n=e.url:(n=m(c.blankURLTitle,{PH1:a.blankCount}),a.blankCount+=1);for(let w of e.explanations){let y={text:w.reason};s+=1,l.push(y)}for(let w of e.children){let y=this.#d(w,a);y.issueCount>0&&(l.push(y.node),s+=y.issueCount,i+=y.frameCount)}let u={text:`(${s}) ${n}`};return l.length?(u={...u,children:l},u.iconName="iframe"):e.url.length||(a.blankCount-=1),{node:u,frameCount:i,issueCount:s}}#c(e,a,i){let s=e.url;s.length===0&&(s=m(c.blankURLTitle,{PH1:a.blankCount}),a.blankCount+=1),e.explanations.forEach(l=>{let n=i.get(l.reason);n===void 0?(n=[s],i.set(l.reason,n)):n.push(s)}),e.children.map(l=>{this.#c(l,a,i)})}};var mt={};C(mt,{BounceTrackingMitigationsView:()=>Me,DEFAULT_VIEW:()=>ut,ScreenStatusType:()=>ct,i18nString:()=>x});import"../../../ui/components/report_view/report_view.js";import"../../../ui/legacy/components/data_grid/data_grid.js";import"../../../ui/kit/kit.js";import*as Ie from"../../../core/i18n/i18n.js";import*as De from"../../../core/sdk/sdk.js";import*as dt from"../../../ui/components/buttons/buttons.js";import*as le from"../../../ui/legacy/legacy.js";import*as K from"../../../ui/lit/lit.js";import*as de from"../../../ui/visual_logging/visual_logging.js";var lt=`devtools-data-grid{margin-top:0}.link,
.devtools-link{color:var(--sys-color-primary);text-decoration:underline;cursor:pointer;outline-offset:var(--sys-size-2)}@media (forced-colors: active){.link,
  .devtools-link{color:linktext;text-decoration-color:linktext}}
/*# sourceURL=${import.meta.resolve("./bounceTrackingMitigationsView.css")} */`;var{html:E}=K,I={bounceTrackingMitigationsTitle:"Bounce tracking mitigations",forceRun:"Force run",runningMitigations:"Running",stateDeletedFor:"State was deleted for the following sites:",checkingPotentialTrackers:"Checking for potential bounce tracking sites.",learnMore:"Learn more: Bounce Tracking Mitigations",noPotentialBounceTrackersIdentified:"State was not cleared for any potential bounce tracking sites. Either none were identified or third-party cookies are not blocked.",featureDisabled:"Bounce tracking mitigations are disabled."},vo=Ie.i18n.registerUIStrings("panels/application/components/BounceTrackingMitigationsView.ts",I),x=Ie.i18n.getLocalizedString.bind(void 0,vo),ct=(s=>(s.INITIALIZING="Initializing",s.RUNNING="Running",s.RESULT="Result",s.DISABLED="Disabled",s))(ct||{}),fo=t=>{let e=t.screenStatus==="Running";return E`
    <devtools-button
      aria-label=${x(I.forceRun)}
      .disabled=${e}
      .spinner=${e}
      .variant=${dt.Button.Variant.PRIMARY}
      @click=${t.runMitigations}
      jslog=${de.action("force-run").track({click:!0})}>
      ${e?E`
        ${x(I.runningMitigations)}`:`
        ${x(I.forceRun)}
      `}
    </devtools-button>
  `},wo=t=>t.seenButtonClick?t.trackingSites.length===0?E`
      <devtools-report-section>
      ${t.screenStatus==="Running"?E`
        ${x(I.checkingPotentialTrackers)}`:`
        ${x(I.noPotentialBounceTrackersIdentified)}
      `}
      </devtools-report-section>
    `:E`
    <devtools-report-section>
      <devtools-data-grid striped inline>
        <table>
          <tr>
            <th id="sites" weight="10" sortable>
              ${x(I.stateDeletedFor)}
            </th>
          </tr>
          ${t.trackingSites.map(e=>E`
            <tr><td>${e}</td></tr>`)}
        </table>
      </devtools-data-grid>
    </devtools-report-section>
  `:K.nothing,bo=t=>t.screenStatus==="Initializing"?K.nothing:t.screenStatus==="Disabled"?E`
      <devtools-report-section>
        ${x(I.featureDisabled)}
      </devtools-report-section>
    `:E`
    <devtools-report-section>
      ${fo(t)}
    </devtools-report-section>
    ${wo(t)}
    <devtools-report-divider>
    </devtools-report-divider>
    <devtools-report-section>
      <devtools-link href="https://privacycg.github.io/nav-tracking-mitigations/#bounce-tracking-mitigations" class="link"
      jslogcontext="learn-more">
        ${x(I.learnMore)}
      </devtools-link>
    </devtools-report-section>
  `,ut=(t,e,a)=>{K.render(E`
    <style>${lt}</style>
    <style>${le.inspectorCommonStyles}</style>
    <devtools-report .data=${{reportTitle:x(I.bounceTrackingMitigationsTitle)}}
                      jslog=${de.pane("bounce-tracking-mitigations")}>
      ${bo(t)}
    </devtools-report>
  `,a,{container:{classes:["overflow-auto"]}})},Me=class extends le.Widget.Widget{#e=[];#t="Initializing";#o=!1;#r;constructor(e,a=ut){super(e,{useShadowDom:"pure"}),this.#r=a;let i=De.TargetManager.TargetManager.instance().primaryPageTarget();i?i.systemInfo().invoke_getFeatureState({featureState:"DIPS"}).then(s=>{this.#t=s.featureEnabled?"Result":"Disabled",this.requestUpdate()}):this.#t="Result"}wasShown(){super.wasShown(),this.requestUpdate()}performUpdate(){this.#r({screenStatus:this.#t,trackingSites:this.#e,seenButtonClick:this.#o,runMitigations:this.#i.bind(this)},void 0,this.contentElement)}async#i(){let e=De.TargetManager.TargetManager.instance().primaryPageTarget();if(!e)return;this.#o=!0,this.#t="Running",this.requestUpdate();let a=await e.storageAgent().invoke_runBounceTrackingMitigations();this.#e=[],a.deletedSites.forEach(i=>{this.#e.push(i)}),this.#a()}#a(){this.#t="Result",this.requestUpdate()}};var ht={};C(ht,{CrashReportContextGrid:()=>$e,DEFAULT_VIEW:()=>pt,i18nString:()=>Z});import"../../../ui/legacy/components/data_grid/data_grid.js";import*as xe from"../../../core/host/host.js";import*as Le from"../../../core/i18n/i18n.js";import*as ce from"../../../ui/legacy/legacy.js";import{html as gt,render as ko}from"../../../ui/lit/lit.js";var Q={key:"Key",value:"Value",copyKey:"Copy key",copyValue:"Copy value"},yo=Le.i18n.registerUIStrings("panels/application/components/CrashReportContextGrid.ts",Q),Z=Le.i18n.getLocalizedString.bind(void 0,yo),pt=(t,e,a)=>{ko(gt`
      <style>
        :host {
          display: block;
        }

        div {
          overflow: auto;
        }

        td {
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
      </style>
      <style>${ce.inspectorCommonStyles}</style>
      <div>
        <devtools-data-grid striped inline>
          <table>
            <thead>
              <tr>
                <th id="key" weight="50">${Z(Q.key)}</th>
                <th id="value" weight="50">${Z(Q.value)}</th>
              </tr>
            </thead>
            <tbody>
              ${t.entries.map(i=>gt`
                <tr class=${t.selectedKey===i.key?"selected":""}
                    @select=${()=>t.onSelect(i.key)}
                    @contextmenu=${s=>t.onContextMenu(s,i.key,i.value)}>
                  <td title=${i.key}>${i.key}</td>
                  <td title=${i.value}>${i.value}</td>
                </tr>
              `)}
            </tbody>
          </table>
        </devtools-data-grid>
      </div>
    `,a)},$e=class extends ce.Widget.Widget{#e=[];#t=[];#o;#r=[];#i;constructor(e,a=pt){super(e,{useShadowDom:!0}),this.#i=a}set data(e){this.#e=e.entries,this.#o=e.selectedKey,this.#r=e.filters||[],this.requestUpdate()}#a(){if(this.#r.length===0){this.#t=this.#e;return}this.#t=this.#e.filter(e=>this.#r.every(a=>{let i=a.regex;if(!i)return!0;let s=i.test(e.key)||i.test(e.value);return a.negative?!s:s}))}#n(e,a,i){let l=e.detail;l.defaultSection().appendItem(Z(Q.copyKey),()=>{xe.InspectorFrontendHost.InspectorFrontendHostInstance.copyText(a)},{jslogContext:"copy-key"}),l.defaultSection().appendItem(Z(Q.copyValue),()=>{xe.InspectorFrontendHost.InspectorFrontendHostInstance.copyText(i)},{jslogContext:"copy-value"})}performUpdate(){this.#a(),this.#i({entries:this.#t,selectedKey:this.#o,onSelect:e=>this.element.dispatchEvent(new CustomEvent("select",{detail:e})),onContextMenu:(e,a,i)=>this.#n(e,a,i)},void 0,this.contentElement)}};var bt={};C(bt,{DEFAULT_VIEW:()=>wt,EndpointsGrid:()=>Be,i18nString:()=>Ne});import"../../../ui/legacy/components/data_grid/data_grid.js";import*as H from"../../../core/i18n/i18n.js";import*as me from"../../../ui/legacy/legacy.js";import*as So from"../../../ui/lit/lit.js";import*as ft from"../../../ui/visual_logging/visual_logging.js";var vt=`@scope to (devtools-widget > *){:scope{overflow:auto;height:100%}.endpoints-container{height:100%;display:flex;flex-direction:column;width:100%}.endpoints-header{font-size:15px;background-color:var(--sys-color-surface2);padding:var(--sys-size-1) var(--sys-size-3);flex-shrink:0}devtools-data-grid{flex:auto}}
/*# sourceURL=${import.meta.resolve("./endpointsGrid.css")} */`;var Ee={noEndpointsToDisplay:"No endpoints to display",endpointsDescription:"Here you will find the list of endpoints that receive the reports"},To=H.i18n.registerUIStrings("panels/application/components/EndpointsGrid.ts",Ee),Ne=H.i18n.getLocalizedString.bind(void 0,To),{render:Po,html:ue}=So,wt=(t,e,a)=>{Po(ue`
    <style>${vt}</style>
    <style>${me.inspectorCommonStyles}</style>
    <div class="endpoints-container" jslog=${ft.section("endpoints")}>
      <div class="endpoints-header">${H.i18n.lockedString("Endpoints")}</div>
      ${t.endpoints.size>0?ue`
        <devtools-data-grid striped>
         <table>
          <tr>
            <th id="origin" weight="30">${H.i18n.lockedString("Origin")}</th>
            <th id="name" weight="20">${H.i18n.lockedString("Name")}</th>
            <th id="url" weight="30">${H.i18n.lockedString("URL")}</th>
          </tr>
          ${Array.from(t.endpoints).map(([i,s])=>s.map(l=>ue`<tr>
                <td>${i}</td>
                <td>${l.groupName}</td>
                <td>${l.url}</td>
              </tr>`)).flat()}
          </table>
        </devtools-data-grid>
      `:ue`
        <div class="empty-state">
          <span class="empty-state-header">${Ne(Ee.noEndpointsToDisplay)}</span>
          <span class="empty-state-description">${Ne(Ee.endpointsDescription)}</span>
        </div>
      `}
    </div>
  `,a)},Be=class extends me.Widget.Widget{endpoints=new Map;#e;constructor(e,a=wt){super(e),this.#e=a,this.requestUpdate()}performUpdate(){this.#e({endpoints:this.endpoints},void 0,this.contentElement)}};var Pt={};C(Pt,{PermissionsPolicySection:()=>Ue,renderIconLink:()=>Ae});import"../../../ui/kit/kit.js";import"../../../ui/components/report_view/report_view.js";import*as Fe from"../../../core/common/common.js";import*as pe from"../../../core/i18n/i18n.js";import*as yt from"../../../core/sdk/sdk.js";import*as z from"../../../generated/protocol.js";import*as St from"../../network/forward/forward.js";import*as te from"../../../ui/components/buttons/buttons.js";import*as Tt from"../../../ui/legacy/legacy.js";import{html as V,nothing as ee,render as Co}from"../../../ui/lit/lit.js";import*as ge from"../../../ui/visual_logging/visual_logging.js";var kt=`@scope to (devtools-widget > *){:scope{display:contents}.text-ellipsis{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.link,
  .devtools-link{color:var(--sys-color-primary);text-decoration:underline;cursor:pointer;outline-offset:var(--sys-size-2)}button.link{border:none;background:none;font-family:inherit;font-size:inherit}.policies-list{padding-top:3px}.permissions-row{display:flex;line-height:22px}.permissions-row div{padding-right:5px}.feature-name{width:135px}.allowed-icon{vertical-align:sub}.block-reason{width:215px}.disabled-features-button{padding-left:var(--sys-size-3)}}
/*# sourceURL=${import.meta.resolve("./permissionsPolicySection.css")} */`;var D={showDetails:"Show details",hideDetails:"Hide details",allowedFeatures:"Allowed Features",disabledFeatures:"Disabled Features",clickToShowHeader:'Click to reveal the request whose "`Permissions-Policy`" HTTP header disables this feature.',clickToShowIframe:"Click to reveal the top-most iframe which does not allow this feature in the elements panel.",disabledByIframe:'missing in iframe "`allow`" attribute',disabledByHeader:'disabled by "`Permissions-Policy`" header',disabledByFencedFrame:"disabled inside a `fencedframe`"},Ro=pe.i18n.registerUIStrings("panels/application/components/PermissionsPolicySection.ts",D),$=pe.i18n.getLocalizedString.bind(void 0,Ro);function Ae(t,e,a,i){return V`
    <devtools-button
      .iconName=${t}
      title=${e}
      aria-label=${e}
      .variant=${te.Button.Variant.ICON}
      .size=${te.Button.Size.SMALL}
      @click=${a}
      jslog=${ge.action().track({click:!0}).context(i)}>
    </devtools-button>`}function Do(t){return t.length?V`
    <devtools-report-key>${$(D.allowedFeatures)}</devtools-report-key>
    <devtools-report-value>${t.map(({feature:e})=>e).join(", ")}</devtools-report-value>`:ee}function Mo(t,e,a,i,s){if(!t.length)return ee;if(!e)return V`
      <devtools-report-key>${$(D.disabledFeatures)}</devtools-report-key>
      <devtools-report-value>
        ${t.map(({policy:n})=>n.feature).join(", ")}
        <devtools-button
            class="disabled-features-button"
            .variant=${te.Button.Variant.OUTLINED}
            @click=${a}
            jslog=${ge.action("show-disabled-features-details").track({click:!0})}>
          ${$(D.showDetails)}
        </devtools-button>
      </devtools-report-value>`;let l=t.map(({policy:n,blockReason:u,linkTargetDOMNode:w,linkTargetRequest:y})=>{let O=(()=>{switch(u){case z.Page.PermissionsPolicyBlockReason.IframeAttribute:return $(D.disabledByIframe);case z.Page.PermissionsPolicyBlockReason.Header:return $(D.disabledByHeader);case z.Page.PermissionsPolicyBlockReason.InFencedFrameTree:return $(D.disabledByFencedFrame);default:return""}})();return V`
      <div class="permissions-row">
        <div>
          <devtools-icon class="allowed-icon extra-large" name="cross-circle">
          </devtools-icon>
        </div>
        <div class="feature-name text-ellipsis">${n.feature}</div>
        <div class="block-reason">${O}</div>
        <div>
          ${w?Ae("code-circle",$(D.clickToShowIframe),()=>i(w),"reveal-in-elements"):ee}
          ${y?Ae("arrow-up-down-circle",$(D.clickToShowHeader),()=>s(y),"reveal-in-network"):ee}
        </div>
      </div>`});return V`
    <devtools-report-key>${$(D.disabledFeatures)}</devtools-report-key>
    <devtools-report-value class="policies-list">
      ${l}
      <div class="permissions-row">
        <devtools-button
            .variant=${te.Button.Variant.OUTLINED}
            @click=${a}
            jslog=${ge.action("hide-disabled-features-details").track({click:!0})}>
          ${$(D.hideDetails)}
        </devtools-button>
      </div>
    </devtools-report-value>`}var Io=(t,e,a)=>{Co(V`
    <style>${kt}</style>
    <devtools-report-section-header>
      ${pe.i18n.lockedString("Permissions Policy")}
    </devtools-report-section-header>
    ${Do(t.allowed)}
    ${t.allowed.length>0&&t.disallowed.length>0?V`<devtools-report-divider class="subsection-divider"></devtools-report-divider>`:ee}
    ${Mo(t.disallowed,t.showDetails,t.onToggleShowDetails,t.onRevealDOMNode,t.onRevealHeader)}
    <devtools-report-divider></devtools-report-divider>`,a)},Ue=class extends Tt.Widget.Widget{#e=[];#t=!1;#o;constructor(e,a=Io){super(e,{useShadowDom:!1}),this.#o=a}set policies(e){this.#e=e,this.requestUpdate()}get policies(){return this.#e}set showDetails(e){this.#t=e,this.requestUpdate()}get showDetails(){return this.#t}#r(){this.showDetails=!this.showDetails}async#i(e){await Fe.Revealer.reveal(e)}async#a(e){if(!e)return;let a=e.responseHeaderValue("permissions-policy")?"permissions-policy":"feature-policy",i=St.UIRequestLocation.UIRequestLocation.responseHeaderMatch(e,{name:a,value:""});await Fe.Revealer.reveal(i)}async performUpdate(){let e=yt.FrameManager.FrameManager.instance(),a=this.#e.sort((n,u)=>n.feature.localeCompare(u.feature)),i=a.filter(n=>n.allowed).sort((n,u)=>n.feature.localeCompare(u.feature)),s=a.filter(n=>!n.allowed).sort((n,u)=>n.feature.localeCompare(u.feature)),l=this.#t?await Promise.all(s.map(async n=>{let u=n.locator?e.getFrame(n.locator.frameId):void 0,w=n.locator?.blockReason,y=await(w===z.Page.PermissionsPolicyBlockReason.IframeAttribute&&u?.getOwnerDOMNodeOrDocument()||void 0),O=u?.resourceForURL(u.url),Jt=w===z.Page.PermissionsPolicyBlockReason.Header&&O?.request||void 0;return{policy:n,blockReason:w,linkTargetDOMNode:y,linkTargetRequest:Jt}})):s.map(n=>({policy:n}));this.#o({allowed:i,disallowed:l,showDetails:this.#t,onToggleShowDetails:this.#r.bind(this),onRevealDOMNode:this.#i.bind(this),onRevealHeader:this.#a.bind(this)},void 0,this.contentElement)}};var $t={};C($t,{ProtocolHandlersView:()=>He});import"../../../ui/kit/kit.js";import*as G from"../../../core/host/host.js";import*as Ve from"../../../core/i18n/i18n.js";import*as Rt from"../../../core/platform/platform.js";import*as Dt from"../../../ui/components/buttons/buttons.js";import*as Mt from"../../../ui/components/input/input.js";import*as It from"../../../ui/i18n/i18n.js";import*as he from"../../../ui/legacy/legacy.js";import{html as j,i18nTemplate as xo,nothing as $o,render as Lo}from"../../../ui/lit/lit.js";import*as xt from"../../../ui/visual_logging/visual_logging.js";var Ct=`:host{display:flex;flex-direction:column}.devtools-link{color:var(--sys-color-primary);text-decoration:underline;cursor:pointer;outline-offset:var(--sys-size-2)}.devtools-link:focus-visible{outline-width:unset}input.devtools-text-input[type="text"]{padding:3px var(--sys-size-4);margin-left:var(--sys-size-3);margin-right:var(--sys-size-3);width:250px;height:25px}input.devtools-text-input[type="text"]::placeholder{color:var(--sys-color-token-subtle)}.protocol-handlers-row{margin:var(--sys-size-3) 0}.inline-icon{width:var(--sys-size-8);height:var(--sys-size-8);&[name="check-circle"]{color:var(--icon-checkmark-green)}}@media (forced-colors: active){.devtools-link:not(.devtools-link-prevent-click){color:linktext}.devtools-link:focus-visible{background:Highlight;color:HighlightText}}
/*# sourceURL=${import.meta.resolve("./protocolHandlersView.css")} */`;var Eo="https://web.dev/url-protocol-handler/",L={protocolDetected:"Found valid protocol handler registration in the {PH1}. With the app installed, test the registered protocols.",protocolNotDetected:"Define protocol handlers in the {PH1} to register your app as a handler for custom protocols when your app is installed.",needHelpReadOur:"Need help? Read {PH1}.",protocolHandlerRegistrations:"URL protocol handler registration for PWAs",manifest:"manifest",testProtocol:"Test protocol",dropdownLabel:"Select protocol handler",textboxLabel:"Query parameter or endpoint for protocol handler",textboxPlaceholder:"Enter URL"},We=Ve.i18n.registerUIStrings("panels/application/components/ProtocolHandlersView.ts",L),_=Ve.i18n.getLocalizedString.bind(void 0,We),No=xo.bind(void 0,We);function Bo(t,e){let a=t.length>0?L.protocolDetected:L.protocolNotDetected;return j`
    <div class="protocol-handlers-row status">
      <devtools-icon class="inline-icon"
                     name=${t.length>0?"check-circle":"info"}>
      </devtools-icon>
      ${It.getFormatLocalizedStringTemplate(We,a,{PH1:j`
        <devtools-link href=${e} jslogcontext="manifest">${_(L.manifest)}</devtools-link>
        `})}
    </div>`}function Fo(t,e,a,i,s){return t.length===0?$o:j`
    <div class="protocol-handlers-row">
      <select class="protocol-select" @change=${a}
              aria-label=${_(L.dropdownLabel)}>
        ${t.filter(l=>l.protocol).map(({protocol:l})=>j`
          <option value=${l} jslog=${xt.item(l).track({click:!0})}>
            ${l}://
          </option>`)}
      </select>
      <input .value=${e} class="devtools-text-input" type="text"
             @change=${i} aria-label=${_(L.textboxLabel)}
             placeholder=${_(L.textboxPlaceholder)} />
      <devtools-button .variant=${Dt.Button.Variant.PRIMARY} @click=${s}>
        ${_(L.testProtocol)}
      </devtools-button>
    </div>`}var Ao=(t,e,a)=>{Lo(j`
    <style>${Ct}</style>
    <style>${he.inspectorCommonStyles}</style>
    <style>${Mt.textInputStyles}</style>
    ${Bo(t.protocolHandler,t.manifestLink)}
    <div class="protocol-handlers-row">
      ${No(L.needHelpReadOur,{PH1:j`
        <devtools-link href=${Eo} class="devtools-link" autofocus jslogcontext="learn-more">
          ${_(L.protocolHandlerRegistrations)}
        </devtools-link>`})}
    </div>
    ${Fo(t.protocolHandler,t.queryInputState,t.protocolSelectHandler,t.queryInputChangeHandler,t.testProtocolClickHandler)}
  `,a,{container:{classes:["vbox"]}})},He=class extends he.Widget.Widget{#e=[];#t=Rt.DevToolsPath.EmptyUrlString;#o="";#r="";#i;constructor(e,a=Ao){super(e,{useShadowDom:!1}),this.#i=a}set protocolHandlers(e){this.#e=e,this.requestUpdate()}get protocolHandlers(){return this.#e}set manifestLink(e){let a=this.#t!==e;this.#t=e,a&&(this.#r="",this.#o=this.#e[0]?.protocol??""),this.requestUpdate()}get manifestLink(){return this.#t}#a=e=>{this.#o=e.target.value};#n=e=>{this.#r=e.target.value,this.requestUpdate()};#s=()=>{let e=`${this.#o}://${this.#r}`;G.InspectorFrontendHost.InspectorFrontendHostInstance.openInNewTab(e),G.userMetrics.actionTaken(G.UserMetrics.Action.CaptureTestProtocolClicked)};performUpdate(){this.#i({protocolHandler:this.#e,manifestLink:this.#t,queryInputState:this.#r,protocolSelectHandler:this.#a,queryInputChangeHandler:this.#n,testProtocolClickHandler:this.#s},void 0,this.contentElement)}};var Nt={};C(Nt,{DEFAULT_VIEW:()=>Et,ReportsGrid:()=>Oe,i18nString:()=>q});import"../../../ui/kit/kit.js";import"../../../ui/legacy/components/data_grid/data_grid.js";import*as F from"../../../core/i18n/i18n.js";import*as ve from"../../../core/root/root.js";import*as fe from"../../../ui/legacy/legacy.js";import*as Uo from"../../../ui/lit/lit.js";import*as Lt from"../../../ui/visual_logging/visual_logging.js";var qe=`@scope to (devtools-widget > *){:scope{overflow:auto;height:100%}.reporting-container{height:100%;display:flex;flex-direction:column;width:100%}.reporting-header{font-size:15px;background-color:var(--sys-color-surface2);padding:var(--sys-size-1) var(--sys-size-3);flex-shrink:0}devtools-data-grid{flex:auto}.inline-icon{vertical-align:text-bottom}}
/*# sourceURL=${import.meta.resolve("./reportsGrid.css")} */`;var W={noReportsToDisplay:"No reports to display",reportingApiDescription:"Here you will find reporting api reports that are generated by the page.",learnMore:"Learn more",status:"Status",destination:"Destination",generatedAt:"Generated at"},Ho=F.i18n.registerUIStrings("panels/application/components/ReportsGrid.ts",W),q=F.i18n.getLocalizedString.bind(void 0,Ho),{render:Vo,html:J}=Uo,Wo="https://developer.chrome.com/docs/capabilities/web-apis/reporting-api",Et=(t,e,a)=>{Vo(J`
    <style>${qe}</style>
    <style>${fe.inspectorCommonStyles}</style>
    <div class="reporting-container" jslog=${Lt.section("reports")}>
      <div class="reporting-header">${F.i18n.lockedString("Reports")}</div>
      ${t.reports.length>0?J`
        <devtools-data-grid striped>
          <table>
            <tr>
              ${t.protocolMonitorExperimentEnabled?J`
                <th id="id" weight="30">${F.i18n.lockedString("ID")}</th>
              `:""}
              <th id="url" weight="30">${F.i18n.lockedString("URL")}</th>
              <th id="type" weight="20">${F.i18n.lockedString("Type")}</th>
              <th id="status" weight="20">
                <style>${qe}</style>
                <span class="status-header">${q(W.status)}</span>
                <devtools-link href="https://web.dev/reporting-api/#report-status"
                jslogcontext="report-status">
                  <devtools-icon class="inline-icon medium" name="help" style="color: var(--icon-link);"
                  ></devtools-icon>
                </devtools-link>
              </th>
              <th id="destination" weight="20">${q(W.destination)}</th>
              <th id="timestamp" weight="20">${q(W.generatedAt)}</th>
              <th id="body" weight="20">${F.i18n.lockedString("Body")}</th>
            </tr>
            ${t.reports.map(i=>J`
              <tr @select=${()=>t.onSelect(i.id)}>
                ${t.protocolMonitorExperimentEnabled?J`<td>${i.id}</td>`:""}
                <td>${i.initiatorUrl}</td>
                <td>${i.type}</td>
                <td>${i.status}</td>
                <td>${i.destination}</td>
                <td>${new Date(i.timestamp*1e3).toLocaleString()}</td>
                <td>${JSON.stringify(i.body)}</td>
              </tr>
            `)}
          </table>
        </devtools-data-grid>
      `:J`
        <div class="empty-state">
          <span class="empty-state-header">${q(W.noReportsToDisplay)}</span>
          <div class="empty-state-description">
            <span>${q(W.reportingApiDescription)}</span>
            <devtools-link
              class="devtools-link"
              href=${Wo}
              jslogcontext="learn-more"
            >${q(W.learnMore)}</devtools-link>
          </div>
        </div>
      `}
    </div>
  `,a)},Oe=class extends fe.Widget.Widget{reports=[];#e=!1;#t;onReportSelected=()=>{};constructor(e,a=Et){super(e),this.#t=a,this.#e=ve.Runtime.experiments.isEnabled(ve.ExperimentNames.ExperimentName.PROTOCOL_MONITOR),this.requestUpdate()}performUpdate(){let e={reports:this.reports,protocolMonitorExperimentEnabled:this.#e,onSelect:this.onReportSelected};this.#t(e,void 0,this.contentElement)}};var Ut={};C(Ut,{ServiceWorkerRouterView:()=>Ke});import*as Ft from"../../../ui/legacy/legacy.js";import{html as At,render as qo}from"../../../ui/lit/lit.js";var Bt=`:host{display:block;white-space:normal;max-width:400px}.router-rules{border:var(--sys-size-1) solid var(--sys-color-divider);border-spacing:0;padding-left:10px;padding-right:10px;line-height:initial;margin-top:0;padding-bottom:var(--sys-size-6);text-wrap:balance}.router-rule{display:flex;margin-top:var(--sys-size-6);flex-direction:column}.rule-id{color:var(--sys-color-token-subtle)}.item{display:flex;flex-direction:column;padding-left:10px}.condition,
.source{list-style:none;display:flex;margin-top:var(--sys-size-3);flex-direction:row}.condition > *,
.source > *{word-break:break-all;line-height:1.5em}.rule-type{flex:0 0 18%}
/*# sourceURL=${import.meta.resolve("./serviceWorkerRouterView.css")} */`;function Oo(t){return At`
    <li class="router-rule">
      <div class="rule-id">Rule ${t.id}</div>
      <ul class="item">
        <li class="condition">
          <div class="rule-type">Condition</div>
          <div class="rule-value">${t.condition}</div>
        </li>
        <li class="source">
          <div class="rule-type">Source</div>
          <div class="rule-value">${t.source}</div>
        </li>
      </ul>
    </li>`}var Ko=(t,e,a)=>{qo(At`
    <style>${Bt}</style>
    <ul class="router-rules">
      ${t.rules.map(Oo)}
    </ul>`,a)},Ke=class extends Ft.Widget.Widget{#e=[];#t;constructor(e,a=Ko){super(e,{useShadowDom:!0}),this.#t=a}set rules(e){this.#e=e,this.#e.length>0&&this.requestUpdate()}get rules(){return this.#e}performUpdate(){this.#t({rules:this.#e},void 0,this.contentElement)}};var _t={};C(_t,{StorageBucketRevealInfo:()=>we,StorageMetadataView:()=>be});import"../../../ui/components/report_view/report_view.js";import"../../../ui/kit/kit.js";import*as Vt from"../../../core/common/common.js";import*as oe from"../../../core/i18n/i18n.js";import*as X from"../../../core/sdk/sdk.js";import*as Wt from"../../../ui/components/buttons/buttons.js";import*as qt from"../../../ui/components/legacy_wrapper/legacy_wrapper.js";import*as Ot from"../../../ui/components/render_coordinator/render_coordinator.js";import*as Kt from"../../../ui/legacy/legacy.js";import{html as S,nothing as P,render as zo}from"../../../ui/lit/lit.js";import*as zt from"../../../ui/visual_logging/visual_logging.js";var Ht=`.default-bucket{font-style:italic}
/*# sourceURL=${import.meta.resolve("./storageMetadataView.css")} */`;var g={origin:"Frame origin",topLevelSite:"Top-level site",opaque:"(opaque)",isOpaque:"Is opaque",isThirdParty:"Is third-party",yes:"Yes",no:"No",yesBecauseTopLevelIsOpaque:"Yes, because the top-level site is opaque",yesBecauseKeyIsOpaque:"Yes, because the storage key is opaque",yesBecauseOriginNotInTopLevelSite:"Yes, because the origin is outside of the top-level site",yesBecauseAncestorChainHasCrossSite:"Yes, because the ancestry chain contains a third-party origin",loading:"Loading…",bucketName:"Bucket name",defaultBucket:"Default bucket",persistent:"Is persistent",durability:"Durability",quota:"Quota",expiration:"Expiration",none:"None",deleteBucket:"Delete bucket",confirmBucketDeletion:'Delete the "{PH1}" bucket?',bucketWillBeRemoved:"The selected storage bucket and contained data will be removed."},_o=oe.i18n.registerUIStrings("panels/application/components/StorageMetadataView.ts",g),p=oe.i18n.getLocalizedString.bind(void 0,_o),we=class{constructor(e){this.bucketInfo=e}bucketInfo},be=class extends qt.LegacyWrapper.WrappableComponent{#e=this.attachShadow({mode:"open"});#t;#o=null;#r=null;#i=!1;setStorageKey(e){this.#o=X.StorageKeyManager.parseStorageKey(e),this.render()}setStorageBucket(e){this.#r=e,this.setStorageKey(e.bucket.storageKey)}setShowOnlyBucket(e){this.#i=e}enableStorageBucketControls(e){this.#t=e,this.#o&&this.render()}render(){return Ot.write("StorageMetadataView render",async()=>{zo(S`
        <style>${Ht}</style>
        <devtools-report .data=${{reportTitle:this.getTitle()??p(g.loading)}}>
          ${await this.renderReportContent()}
        </devtools-report>`,this.#e,{host:this})})}getTitle(){if(!this.#o)return;let e=this.#o.origin,a=this.#r?.bucket.name||p(g.defaultBucket);return this.#t?`${a} - ${e}`:e}key(e){return S`<devtools-report-key>${e}</devtools-report-key>`}value(e){return S`<devtools-report-value>${e}</devtools-report-value>`}async renderReportContent(){if(!this.#o)return P;let e=this.#o.origin,a=!!this.#o.components.get(X.StorageKeyManager.StorageKeyComponent.ANCESTOR_CHAIN_BIT),i=!!this.#o.components.get(X.StorageKeyManager.StorageKeyComponent.NONCE_HIGH),s=!!this.#o.components.get(X.StorageKeyManager.StorageKeyComponent.TOP_LEVEL_SITE_OPAQUE_NONCE_HIGH),l=this.#o.components.get(X.StorageKeyManager.StorageKeyComponent.TOP_LEVEL_SITE),n=a?p(g.yesBecauseAncestorChainHasCrossSite):i?p(g.yesBecauseKeyIsOpaque):s?p(g.yesBecauseTopLevelIsOpaque):l&&e!==l?p(g.yesBecauseOriginNotInTopLevelSite):null;return S`
        ${l&&e!==l?S`${this.key(p(g.origin))}
            ${this.value(S`<div class="text-ellipsis" title=${e}>${e}</div>`)}`:P}
        ${l||s?this.key(p(g.topLevelSite)):P}
        ${l?this.value(l):P}
        ${s?this.value(p(g.opaque)):P}
        ${n?S`
          ${this.key(p(g.isThirdParty))}${this.value(n)}`:P}
        ${i||s?this.key(p(g.isOpaque)):P}
        ${i?this.value(p(g.yes)):P}
        ${s?this.value(p(g.yesBecauseTopLevelIsOpaque)):P}
        ${this.#r?this.#a():P}
        ${this.#t?this.#s():P}`}#a(){if(!this.#r)throw new Error("Should not call #renderStorageBucketInfo if #bucket is null.");let{bucket:{name:e},persistent:a,durability:i,quota:s}=this.#r,l=!e,n=()=>l?S`<span class="default-bucket">${p(g.defaultBucket)}</span>`:this.#i?S`<devtools-link
        @click=${w=>{w.preventDefault(),Vt.Revealer.reveal(new we(this.#r))}}
        title=${e}
        jslog=${zt.action("storage-bucket").track({click:!0})}
      >${e}</devtools-link>`:S`${e}`;return this.#i?S`
        ${this.key(p(g.bucketName))}
        ${this.value(n())}`:S`
      ${this.key(p(g.bucketName))}
      ${this.value(n())}
      ${this.key(p(g.persistent))}
      ${this.value(p(a?g.yes:g.no))}
      ${this.key(p(g.durability))}
      ${this.value(i)}
      ${s!==0?S`
        ${this.key(p(g.quota))}
        ${this.value(oe.ByteUtilities.bytesToString(s))}
      `:P}
      ${this.key(p(g.expiration))}
      ${this.value(this.#n())}`}#n(){if(!this.#r)throw new Error("Should not call #getExpirationString if #bucket is null.");let{expiration:e}=this.#r;return e===0?p(g.none):new Date(e*1e3).toLocaleString()}#s(){return S`
    <devtools-report-divider></devtools-report-divider>
    <devtools-report-section>
      <devtools-button aria-label=${p(g.deleteBucket)}
                       .variant=${Wt.Button.Variant.OUTLINED}
                       @click=${this.#l}>
        ${p(g.deleteBucket)}
      </devtools-button>
    </devtools-report-section>`}async#l(){if(!this.#t||!this.#r)throw new Error("Should not call #deleteBucket if #storageBucketsModel or #storageBucket is null.");await Kt.UIUtils.ConfirmDialog.show(p(g.bucketWillBeRemoved),p(g.confirmBucketDeletion,{PH1:this.#r.bucket.name||""}),this,{jslogContext:"delete-bucket-confirmation"})&&this.#t.deleteBucket(this.#r.bucket)}};customElements.define("devtools-storage-metadata-view",be);var Gt={};C(Gt,{TrustTokensView:()=>Ge,i18nString:()=>B});import"../../../ui/kit/kit.js";import"../../../ui/legacy/components/data_grid/data_grid.js";import*as Je from"../../../core/i18n/i18n.js";import*as _e from"../../../core/sdk/sdk.js";import*as je from"../../../ui/components/buttons/buttons.js";import*as ye from"../../../ui/legacy/legacy.js";import*as Xe from"../../../ui/lit/lit.js";import*as re from"../../../ui/visual_logging/visual_logging.js";var jt=`:host{padding:var(--sys-size-9);height:100%;display:flex}.heading{font-size:15px}devtools-data-grid{margin-top:var(--sys-size-9);& devtools-button{width:var(--sys-size-7);height:var(--sys-size-7)}}devtools-icon{width:var(--sys-size-7);height:var(--sys-size-7)}.no-tt-message{margin-top:var(--sys-size-9)}
/*# sourceURL=${import.meta.resolve("./trustTokensView.css")} */`;var jo="https://developers.google.com/privacy-sandbox/protections/private-state-tokens",{html:ke}=Xe,N={issuer:"Issuer",storedTokenCount:"Stored token count",allStoredTrustTokensAvailableIn:"All stored private state tokens available in this browser instance.",noTrustTokens:"No private state tokens detected",trustTokensDescription:"On this page you can view all available private state tokens in the current browsing context.",deleteTrustTokens:"Delete all stored private state tokens issued by {PH1}.",trustTokens:"Private state tokens",learnMore:"Learn more"},Go=Je.i18n.registerUIStrings("panels/application/components/TrustTokensView.ts",N),B=Je.i18n.getLocalizedString.bind(void 0,Go),Jo=1e3;function Xo(t){return t.tokens.length===0?ke`
        <div jslog=${re.pane("trust-tokens")}>
          <div class="empty-state" jslog=${re.section().context("empty-view")}>
            <div class="empty-state-header">${B(N.noTrustTokens)}</div>
            <div class="empty-state-description">
              <span>${B(N.trustTokensDescription)}</span>
              <devtools-link
                class="devtools-link"
                href=${jo}
                .jslogContext=${"learn-more"}
              >${B(N.learnMore)}</devtools-link>
            </div>
          </div>
        </div>
      `:ke`
      <div jslog=${re.pane("trust-tokens")}>
        <span class="heading">${B(N.trustTokens)}</span>
        <devtools-icon name="info" title=${B(N.allStoredTrustTokensAvailableIn)}></devtools-icon>
        <devtools-data-grid striped inline>
          <table>
            <tr>
              <th id="issuer" weight="10" sortable>${B(N.issuer)}</th>
              <th id="count" weight="5" sortable>${B(N.storedTokenCount)}</th>
              <th id="delete-button" weight="1" sortable></th>
            </tr>
            ${t.tokens.filter(e=>e.count>0).map(e=>ke`
                <tr>
                  <td>${ze(e.issuerOrigin)}</td>
                  <td>${e.count}</td>
                  <td>
                    <devtools-button .iconName=${"bin"}
                                    .jslogContext=${"delete-all"}
                                    .size=${je.Button.Size.SMALL}
                                    .title=${B(N.deleteTrustTokens,{PH1:ze(e.issuerOrigin)})}
                                    .variant=${je.Button.Variant.ICON}
                                    @click=${()=>t.deleteClickHandler(ze(e.issuerOrigin))}></devtools-button>
                  </td>
                </tr>
              `)}
          </table>
        </devtools-data-grid>
      </div>
    `}var Yo=(t,e,a)=>{Xe.render(ke`
    <style>${jt}</style>
    <style>${ye.inspectorCommonStyles}</style>
    ${Xo(t)}
  `,a)},Ge=class extends ye.Widget.VBox{#e=0;#t=[];#o;constructor(e,a=Yo){super(e,{useShadowDom:!0}),this.#o=a}wasShown(){super.wasShown(),this.requestUpdate(),this.#e=window.setInterval(this.requestUpdate.bind(this),Jo)}willHide(){super.willHide(),window.clearInterval(this.#e),this.#e=0}async performUpdate(){let e=_e.TargetManager.TargetManager.instance().primaryPageTarget();if(!e)return;let{tokens:a}=await e.storageAgent().invoke_getTrustTokens();a.sort((i,s)=>i.issuerOrigin.localeCompare(s.issuerOrigin)),this.#t=a,this.#o({tokens:this.#t,deleteClickHandler:this.#r.bind(this)},void 0,this.contentElement)}#r(e){_e.TargetManager.TargetManager.instance().primaryPageTarget()?.storageAgent().invoke_clearTrustTokens({issuerOrigin:e})}};function ze(t){return t.replace(/\/$/,"")}export{ot as AdsView,st as BackForwardCacheView,mt as BounceTrackingMitigationsView,ht as CrashReportContextGrid,bt as EndpointsGrid,Pt as PermissionsPolicySection,$t as ProtocolHandlersView,Nt as ReportsGrid,Ut as ServiceWorkerRouterView,_t as StorageMetadataView,Gt as TrustTokensView};
