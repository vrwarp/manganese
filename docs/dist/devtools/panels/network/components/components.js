var rt=Object.defineProperty;var $=(r,e)=>{for(var t in e)rt(r,t,{get:e[t],enumerable:!0})};var Ne={};$(Ne,{CATEGORY_NAME_GENERAL:()=>G,CATEGORY_NAME_OPEN_INFO:()=>Q,CATEGORY_NAME_OPTIONS:()=>Y,DEFAULT_VIEW:()=>Re,DirectSocketConnectionView:()=>pe});import*as Te from"../../../core/common/common.js";import*as J from"../../../core/host/host.js";import*as h from"../../../core/i18n/i18n.js";import*as R from"../../../core/sdk/sdk.js";import*as X from"../../../ui/legacy/legacy.js";import*as z from"../../../ui/lit/lit.js";import*as C from"../../../ui/visual_logging/visual_logging.js";var W=`.header{background-color:var(--sys-color-surface1);border-bottom:var(--sys-size-1) solid var(--sys-color-divider);border-top:var(--sys-size-1) solid var(--sys-color-divider);line-height:25px;padding:0 5px}.header::marker{font-size:var(--sys-typescale-body5-size);line-height:1}.header:focus{background-color:var(--sys-color-state-header-hover)}.header:focus-visible{outline:var(--sys-size-2) solid var(--sys-color-state-focus-ring);outline-offset:calc(-1 * var(--sys-size-2))}details[open] .header-count{display:none}details .hide-when-closed{display:none}details[open] .hide-when-closed{display:block}details summary input{vertical-align:middle}.row{display:flex;line-height:18px;padding-left:var(--sys-size-5);gap:var(--sys-size-6);user-select:text;margin:var(--sys-size-3) 0}div.raw-headers-row{display:block}.row:first-of-type{margin-top:var(--sys-size-5)}.row:last-child{margin-bottom:var(--sys-size-5)}.header-name{color:var(--sys-color-on-surface-subtle);font:var(--sys-typescale-body5-medium);width:30%;min-width:var(--sys-size-23);max-width:var(--sys-size-28);flex-shrink:0;text-transform:capitalize}.header-value{word-break:break-all;display:flex;align-items:center;gap:var(--sys-size-2);font:var(--sys-typescale-body4-regular)}.header-name,
.header-value{&::selection{color:var(--sys-color-on-tonal-container);background-color:var(--sys-color-tonal-container)}}.green-circle::before,
.red-circle::before,
.yellow-circle::before{content:'';display:inline-block;width:var(--sys-size-6);height:var(--sys-size-6);border-radius:var(--sys-size-4);vertical-align:text-top;margin-right:var(--sys-size-2)}.green-circle::before{background-color:var(--sys-color-green-bright)}.red-circle::before{background-color:var(--sys-color-error-bright)}.yellow-circle::before{background-color:var(--issue-color-yellow)}.status-with-comment{color:var(--sys-color-token-subtle)}.raw-headers{font-family:var(--source-code-font-family);font-size:var(--source-code-font-size);white-space:pre-wrap;word-break:break-all}.link,
.devtools-link{color:var(--sys-color-primary);text-decoration:underline;cursor:pointer;outline-offset:var(--sys-size-2)}.inline-icon{vertical-align:sub}.header-grid-container{display:inline-grid;grid-template-columns:156px 50px 1fr;gap:var(--sys-size-3);width:calc(100% - 15px)}.header-grid-container div:last-child{text-align:right}.header .devtools-link{color:var(--sys-color-on-surface)}devtools-link{position:relative}devtools-link .inline-icon{padding-right:3px;vertical-align:middle}.purple.dot::before{background-color:var(--sys-color-purple-bright);content:var(--image-file-empty);width:var(--sys-size-4);height:var(--sys-size-4);border-radius:var(--sys-shape-corner-full);outline:var(--sys-size-1) solid var(--icon-gap-toolbar);left:9px;position:absolute;top:11px;z-index:1}summary label{display:inline-flex;align-items:center;vertical-align:middle;gap:var(--sys-size-3)}summary devtools-checkbox{margin-top:var(--sys-size-1)}@media (max-width: 480px){.row{flex-wrap:wrap;gap:0}.header-name{width:100%;max-width:none}}
/*# sourceURL=${import.meta.resolve("./RequestHeadersView.css")} */`;var{render:st,html:U}=z,f={general:"General",options:"Options",openInfo:"Open info",type:"DirectSocket type",errorMessage:"Error message",status:"Status",directSocketTypeTcp:"TCP",directSocketTypeUdpConnected:"UDP (connected)",directSocketTypeUdpBound:"UDP (bound)",directSocketStatusOpening:"Opening",directSocketStatusOpen:"Open",directSocketStatusClosed:"Closed",directSocketStatusAborted:"Aborted",joinedMulticastGroups:"joinedMulticastGroups"},it=h.i18n.registerUIStrings("panels/network/components/DirectSocketConnectionView.ts",f),S=h.i18n.getLocalizedString.bind(void 0,it);function nt(r){switch(r){case R.NetworkRequest.DirectSocketType.TCP:return S(f.directSocketTypeTcp);case R.NetworkRequest.DirectSocketType.UDP_BOUND:return S(f.directSocketTypeUdpBound);case R.NetworkRequest.DirectSocketType.UDP_CONNECTED:return S(f.directSocketTypeUdpConnected)}}function at(r){switch(r){case R.NetworkRequest.DirectSocketStatus.OPENING:return S(f.directSocketStatusOpening);case R.NetworkRequest.DirectSocketStatus.OPEN:return S(f.directSocketStatusOpen);case R.NetworkRequest.DirectSocketStatus.CLOSED:return S(f.directSocketStatusClosed);case R.NetworkRequest.DirectSocketStatus.ABORTED:return S(f.directSocketStatusAborted)}}var G="general",Y="options",Q="open-info",Re=(r,e,t)=>{function o(l){return r.openCategories.includes(l)}function s(l,g,T){return U`
        <details
          class="direct-socket-category"
          ?open=${o(l)}
          @toggle=${he=>r.onToggleCategory(he,l)}
          jslog=${C.sectionHeader(l).track({click:!0})}
          aria-label=${g}
        >
          <summary
            class="header"
            @keydown=${he=>r.onSummaryKeyDown(he,l)}
          >
            <div class="header-grid-container">
              <div>
                ${g}
              </div>
              <div class="hide-when-closed"></div>
            </div>
          </summary>
          ${T}
        </details>
      `}function i(l,g,T){return g?U`
        <div class="row">
          <div class="header-name">${l}:</div>
          <div
            class="header-value ${T?.join(" ")}"
            @copy=${()=>r.onCopyRow()}
          >${g}</div>
        </div>
      `:z.nothing}let a=r.socketInfo,d=U`
      <div jslog=${C.section(G)}>
        ${i(S(f.type),nt(a.type))}
        ${i(S(f.status),at(a.status))}
        ${i(S(f.errorMessage),a.errorMessage)}
        ${i(S(f.joinedMulticastGroups),a.joinedMulticastGroups?Array.from(a.joinedMulticastGroups).join(", "):"")}
      </div>`,n=U`
      <div jslog=${C.section(Y)}>
        ${i(h.i18n.lockedString("remoteAddress"),a.createOptions.remoteAddr)}
        ${i(h.i18n.lockedString("remotePort"),a.createOptions.remotePort?.toString(10))}
        ${i(h.i18n.lockedString("localAddress"),a.createOptions.localAddr)}
        ${i(h.i18n.lockedString("localPort"),a.createOptions.localPort?.toString(10))}
        ${i(h.i18n.lockedString("noDelay"),a.createOptions.noDelay?.toString())}
        ${i(h.i18n.lockedString("keepAliveDelay"),a.createOptions.keepAliveDelay?.toString(10))}
        ${i(h.i18n.lockedString("sendBufferSize"),a.createOptions.sendBufferSize?.toString(10))}
        ${i(h.i18n.lockedString("receiveBufferSize"),a.createOptions.receiveBufferSize?.toString(10))}
        ${i(h.i18n.lockedString("dnsQueryType"),a.createOptions.dnsQueryType)}
        ${i(h.i18n.lockedString("multicastTimeToLive"),a.createOptions.multicastTimeToLive?.toString(10))}
        ${i(h.i18n.lockedString("multicastLoopback"),a.createOptions.multicastLoopback?.toString())}
        ${i(h.i18n.lockedString("multicastAllowAddressSharing"),a.createOptions.multicastAllowAddressSharing?.toString())}
      </div>`,v=z.nothing;a.openInfo&&(v=U`
          <div jslog=${C.section(Q)}>
            ${i(h.i18n.lockedString("remoteAddress"),a.openInfo.remoteAddr)}
            ${i(h.i18n.lockedString("remotePort"),a.openInfo?.remotePort?.toString(10))}
            ${i(h.i18n.lockedString("localAddress"),a.openInfo.localAddr)}
            ${i(h.i18n.lockedString("localPort"),a.openInfo?.localPort?.toString(10))}
          </div>`),st(U`
    <style>${X.inspectorCommonStyles}</style>
    <style>${W}</style>
    ${s(G,S(f.general),d)}
    ${s(Y,S(f.options),n)}
    ${a.openInfo?s(Q,S(f.openInfo),v):z.nothing}
  `,t,{container:{attributes:{jslog:`${C.pane("connection-info").track({resize:!0})}`}}})},pe=class extends X.Widget.Widget{#t;#e;constructor(e,t=Re){super({useShadowDom:"pure"}),this.#t=e,this.#e=t,this.performUpdate()}wasShown(){super.wasShown(),this.#t.addEventListener(R.NetworkRequest.Events.TIMING_CHANGED,this.requestUpdate,this)}willHide(){super.willHide(),this.#t.removeEventListener(R.NetworkRequest.Events.TIMING_CHANGED,this.requestUpdate,this)}performUpdate(){if(!this.#t||!this.#t.directSocketInfo)return;let e=[G,Y,Q].filter(o=>this.#r(o).get(),this),t={socketInfo:this.#t.directSocketInfo,openCategories:e,onSummaryKeyDown:(o,s)=>{if(!o.target)return;let a=o.target.parentElement;if(!a)throw new Error("<details> element is not found for a <summary> element");let d;switch(o.key){case"ArrowLeft":d=!1;break;case"ArrowRight":d=!0;break;default:return}a.open!==d&&this.#o(s,d)},onToggleCategory:(o,s)=>{let i=o.target;this.#o(s,i.open)},onCopyRow:()=>{J.userMetrics.actionTaken(J.UserMetrics.Action.NetworkPanelCopyValue)}};this.#e(t,void 0,this.contentElement)}#o(e,t){this.#r(e).set(t),this.requestUpdate()}#r(e){return Te.Settings.Settings.instance().createSetting(`connection-info-${e}-category-expanded`,!0)}};var He={};$(He,{EditableSpan:()=>Z});import*as me from"../../../ui/components/helpers/helpers.js";import{html as lt,render as dt}from"../../../ui/lit/lit.js";import*as Le from"../../../ui/visual_logging/visual_logging.js";var xe=`:host{display:inline}.editable{cursor:text;overflow-wrap:anywhere;min-height:18px;line-height:18px;min-width:0.5em;background:transparent;border:none;border-radius:var(--sys-shape-corner-extra-small);outline:none;display:inline-block;font-family:var(--monospace-font-family);font-size:var(--monospace-font-size);&:hover{border:var(--sys-size-1) solid var(--sys-color-neutral-outline)}&:focus{border:var(--sys-size-1) solid var(--sys-color-state-focus-ring)}}.editable::selection{color:var(--sys-color-on-tonal-container);background-color:var(--sys-color-tonal-container)}
/*# sourceURL=${import.meta.resolve("./EditableSpan.css")} */`;var Z=class extends HTMLElement{#t=this.attachShadow({mode:"open"});#e="";connectedCallback(){this.#t.addEventListener("focusin",this.#s.bind(this)),this.#t.addEventListener("keydown",this.#o.bind(this)),this.#t.addEventListener("input",this.#r.bind(this))}set data(e){this.#e=e.value,me.ScheduledRender.scheduleRender(this,this.#n)}get value(){return this.#t.querySelector("span")?.innerText||""}set value(e){this.#e=e;let t=this.#t.querySelector("span");t&&(t.innerText=e)}#o(e){e.key==="Enter"&&(e.preventDefault(),e.target?.blur())}#r(e){this.#e=e.target.innerText}#s(e){let t=e.target,o=window.getSelection(),s=document.createRange();s.selectNodeContents(t),o?.removeAllRanges(),o?.addRange(s)}#n(){if(!me.ScheduledRender.isScheduledRender(this))throw new Error("HeaderSectionRow render was not scheduled");dt(lt`
      <style>${xe}</style>
      <span
        contenteditable="plaintext-only"
        class="editable"
        tabindex="0"
        .innerText=${this.#e}
        jslog=${Le.value("header-editor").track({change:!0,keydown:"Enter|Escape"})}
        ></span>`,this.#t,{host:this})}focus(){requestAnimationFrame(()=>{this.#t.querySelector(".editable")?.focus()})}};customElements.define("devtools-editable-span",Z);var $e={};$($e,{EditingAllowedStatus:()=>ie,EnableHeaderEditingEvent:()=>te,HeaderEditedEvent:()=>F,HeaderRemovedEvent:()=>ee,HeaderSectionRow:()=>oe,compareHeaders:()=>c,isValidHeaderName:()=>B});import"../../../ui/kit/kit.js";import*as I from"../../../core/host/host.js";import*as re from"../../../core/i18n/i18n.js";import*as Ie from"../../../core/platform/platform.js";import*as Oe from"../../../core/sdk/sdk.js";import*as se from"../../../third_party/chromium/client-variations/client-variations.js";import*as q from"../../../ui/components/buttons/buttons.js";import*as O from"../../../ui/components/helpers/helpers.js";import*as Pe from"../../../ui/legacy/legacy.js";import*as w from"../../../ui/lit/lit.js";import*as ve from"../../../ui/visual_logging/visual_logging.js";var Ce=`:host{display:block}.row{display:flex;line-height:18px;padding-left:var(--sys-size-5);gap:var(--sys-size-6);user-select:text;margin:var(--sys-size-3) 0}.row:hover{background-color:var(--sys-color-state-hover-on-subtle)}.header-name{font:var(--sys-typescale-body5-medium);color:var(--sys-color-on-surface-subtle);width:30%;min-width:var(--sys-size-23);max-width:var(--sys-size-28);flex-shrink:0;text-transform:capitalize;overflow-wrap:break-word}.header-name,
.header-value{&::selection{color:var(--sys-color-on-tonal-container);background-color:var(--sys-color-tonal-container)}}.header-name.pseudo-header{text-transform:none}.header-editable .header-name{color:var(--sys-color-token-property-special)}.row.header-deleted .header-name{color:var(--sys-color-token-subtle)}.header-value{display:flex;overflow-wrap:anywhere;margin-inline-end:var(--sys-size-7);font-family:var(--monospace-font-family);font-size:var(--monospace-font-size)}.header-badge-text{font-variant:small-caps;font-weight:500;white-space:pre-wrap;word-break:break-all;text-transform:none}.header-badge{display:inline;background-color:var(--sys-color-error);color:var(--sys-color-on-error);border-radius:100vh;padding-left:var(--sys-size-4);padding-right:var(--sys-size-4)}.call-to-action{background-color:var(--sys-color-neutral-container);padding:var(--sys-size-5);border-radius:5px;margin:var(--sys-size-3)}.call-to-action-body{display:flex;gap:var(--sys-size-4);padding:var(--sys-size-4) 0;margin-left:var(--sys-size-1);border-left:var(--sys-size-2) solid var(--issue-color-yellow);padding-left:11px;line-height:var(--sys-typescale-body3-line-height)}.call-to-action .explanation{font-weight:bold}.call-to-action code{font-size:90%}.call-to-action .example .comment::before{content:" — "}.link,
.devtools-link{color:var(--sys-color-primary);text-decoration:underline;cursor:pointer;outline-offset:var(--sys-size-2)}.explanation .link{font-weight:normal}.inline-icon{margin-top:var(--sys-size-2)}.row-flex-icon{margin:var(--sys-size-2) 5px 0}.header-value code{display:block;white-space:pre-wrap;font-size:90%;color:var(--sys-color-token-subtle)}devtools-link .inline-icon{padding-right:3px}.header-highlight{background-color:var(--sys-color-yellow-container)}.header-warning{color:var(--sys-color-error)}.header-overridden{background-color:var(--sys-color-tertiary-container);border-left:3px solid var(--sys-color-tertiary);padding-left:5px}.header-deleted{background-color:var(--sys-color-surface-error);border-left:3px solid var(--sys-color-error-bright);color:var(--sys-color-token-subtle);text-decoration:line-through}.header-highlight.header-overridden{background-color:var(--sys-color-yellow-container);border-left:3px solid var(--sys-color-tertiary);padding-left:5px}.inline-button{vertical-align:middle}.row .inline-button{opacity:0%;visibility:hidden;transition:opacity 200ms;padding-left:var(--sys-size-2)}.row.header-overridden:focus-within .inline-button,
.row.header-overridden:hover .inline-button{opacity:100%;visibility:visible}.row:hover .inline-button.enable-editing{opacity:100%;visibility:visible}.flex-right{margin-left:auto}.flex-columns{flex-direction:column}@media (max-width: 480px){.row{flex-wrap:wrap;gap:0}.header-name{width:100%;max-width:none}}
/*# sourceURL=${import.meta.resolve("./HeaderSectionRow.css")} */`;var{render:ct,html:y}=w,k={copyValue:"Copy value",activeClientExperimentVariation:"Active `client experiment variation IDs`.",activeClientExperimentVariationIds:"Active `client experiment variation IDs` that trigger server-side behavior.",decoded:"Decoded:",editHeader:"Override header",headerNamesOnlyLetters:"Header names should contain only letters, digits, hyphens, or underscores",learnMore:"Learn more",learnMoreInTheIssuesTab:"Learn more in the issues tab",reloadPrompt:"Refresh the page/request for these changes to take effect",removeOverride:"Remove this header override"},ut=re.i18n.registerUIStrings("panels/network/components/HeaderSectionRow.ts",k),x=re.i18n.getLocalizedString.bind(void 0,ut),B=r=>/^[a-z0-9_\-]+$/i.test(r),c=(r,e)=>r?.replaceAll(/\s/g," ")===e?.replaceAll(/\s/g," "),F=class r extends Event{static eventName="headeredited";headerName;headerValue;constructor(e,t){super(r.eventName,{}),this.headerName=e,this.headerValue=t}},ee=class r extends Event{static eventName="headerremoved";headerName;headerValue;constructor(e,t){super(r.eventName,{}),this.headerName=e,this.headerValue=t}},te=class r extends Event{static eventName="enableheaderediting";constructor(){super(r.eventName,{})}},oe=class extends HTMLElement{#t=this.attachShadow({mode:"open"});#e=null;#o=!1;#r=!0;set data(e){this.#e=e.header,this.#o=this.#e.originalValue!==void 0&&this.#e.value!==this.#e.originalValue,this.#r=B(this.#e.name),O.ScheduledRender.scheduleRender(this,this.#s)}#s(){if(!O.ScheduledRender.isScheduledRender(this))throw new Error("HeaderSectionRow render was not scheduled");if(!this.#e)return;let e=w.Directives.classMap({row:!0,"header-highlight":!!this.#e.highlight,"header-overridden":!!this.#e.isOverride||this.#o,"header-editable":this.#e.valueEditable===1,"header-deleted":!!this.#e.isDeleted}),t=w.Directives.classMap({"header-name":!0,"pseudo-header":this.#e.name.startsWith(":")}),o=w.Directives.classMap({"header-value":!0,"header-warning":!!this.#e.headerValueIncorrect,"flex-columns":this.#e.name==="x-client-data"&&!this.#e.isResponseHeader}),s=this.#e.nameEditable&&this.#e.valueEditable===1,i=this.#e.nameEditable||this.#e.isDeleted||this.#o;ct(y`
      <style>${Ce}</style>
      <div class=${e}>
        <div class=${t}>
          ${this.#e.headerNotSet?y`<div class="header-badge header-badge-text">${re.i18n.lockedString("not-set")}</div> `:w.nothing}
          ${s&&!this.#r?y`<devtools-icon class="inline-icon disallowed-characters medium" title=${k.headerNamesOnlyLetters} name='cross-circle-filled'>
            </devtools-icon>`:w.nothing}
          ${s&&!this.#e.isDeleted?y`<devtools-editable-span
              @focusout=${this.#m}
              @keydown=${this.#l}
              @input=${this.#u}
              @paste=${this.#g}
              .data=${{value:this.#e.name}}
            ></devtools-editable-span>`:this.#e.name}
        </div>
        <div
          class=${o}
          @copy=${()=>I.userMetrics.actionTaken(I.UserMetrics.Action.NetworkPanelCopyValue)}
          @contextmenu=${this.#f}
        >
          ${this.#n()}
        </div>
        ${i?y`<devtools-icon name="info" class="row-flex-icon flex-right medium" title=${k.reloadPrompt}>
          </devtools-icon>`:w.nothing}
      </div>
      ${this.#p(this.#e.blockedDetails)}
    `,this.#t,{host:this}),this.#e.highlight&&this.scrollIntoView({behavior:"auto"})}#n(){if(!this.#e)return w.nothing;if(this.#e.name==="x-client-data"&&!this.#e.isResponseHeader)return this.#h(this.#e);if(this.#e.isDeleted||this.#e.valueEditable!==1){let e=this.#e.isResponseHeader&&!this.#e.isDeleted&&this.#e.valueEditable!==2;return y`
      ${this.#e.value||""}
      ${this.#a(this.#e)}
      ${e?y`
        <devtools-button
          title=${x(k.editHeader)}
          .accessibleLabel=${x(k.editHeader)}
          .size=${q.Button.Size.SMALL}
          .iconName=${"edit"}
          .variant=${q.Button.Variant.ICON}
          @click=${()=>{this.dispatchEvent(new te)}}
          jslog=${ve.action("enable-header-overrides").track({click:!0})}
          class="enable-editing inline-button"
        ></devtools-button>
      `:w.nothing}
    `}return y`
      <devtools-editable-span
        @focusout=${this.#c}
        @input=${this.#i}
        @paste=${this.#i}
        @keydown=${this.#l}
        .data=${{value:this.#e.value||""}}
      ></devtools-editable-span>
      ${this.#a(this.#e)}
      <devtools-button
        title=${x(k.removeOverride)}
        .size=${q.Button.Size.SMALL}
        .iconName=${"bin"}
        .variant=${q.Button.Variant.ICON}
        class="remove-header inline-button"
        @click=${this.#v}
        jslog=${ve.action("remove-header-override").track({click:!0})}
      ></devtools-button>
    `}#h(e){let t=se.parseClientVariations(e.value||""),o=se.formatClientVariations(t,x(k.activeClientExperimentVariation),x(k.activeClientExperimentVariationIds));return y`
      <div>${e.value||""}</div>
      <div>${x(k.decoded)}</div>
      <code>${o}</code>
    `}focus(){requestAnimationFrame(()=>{this.#t.querySelector(".header-name devtools-editable-span")?.focus()})}#a(e){if(e.name==="set-cookie"&&e.setCookieBlockedReasons){let t=e.setCookieBlockedReasons.map(Oe.NetworkRequest.setCookieBlockedReasonToUiString).join(`
`);return y`
        <devtools-icon class="row-flex-icon medium" title=${t} name='warning-filled'>
        </devtools-icon>
      `}return w.nothing}#p(e){return e?y`
      <div class="call-to-action">
        <div class="call-to-action-body">
          <div class="explanation">${e.explanation()}</div>
          ${e.examples.map(t=>y`
            <div class="example">
              <code>${t.codeSnippet}</code> ${t.comment?y`<span class="comment"> ${t.comment()}</span>`:""}
           </div>`)} ${this.#d(e)}
        </div>
      </div>
    `:w.nothing}#d(e){return e?.reveal?y`
        <div class="devtools-link" @click=${e.reveal}>
          <devtools-icon name="issue-exclamation-filled" class="inline-icon medium">
          </devtools-icon
          >${x(k.learnMoreInTheIssuesTab)}
        </div>
      `:e?.link?y`
        <devtools-link href=${e.link.url} class="link">
          <devtools-icon name="open-externally" class="inline-icon extra-large" style="color: var(--icon-link);">
          </devtools-icon
          >${x(k.learnMore)}
        </devtools-link>
      `:w.nothing}#c(e){let t=e.target;if(!this.#e)return;let o=t.value.trim();c(o,this.#e.value?.trim())||(this.#e.value=o,this.dispatchEvent(new F(this.#e.name,o)),O.ScheduledRender.scheduleRender(this,this.#s)),window.getSelection()?.removeAllRanges(),this.#e.originalName=""}#m(e){let t=e.target;if(!this.#e)return;let o=Ie.StringUtilities.toLowerCaseString(t.value.trim());o===""?t.value=this.#e.name:c(o,this.#e.name.trim())||(this.#e.name=o,this.dispatchEvent(new F(o,this.#e.value||"")),O.ScheduledRender.scheduleRender(this,this.#s)),window.getSelection()?.removeAllRanges()}#v(){if(!this.#e)return;let e=this.#t.querySelector(".header-value devtools-editable-span");this.#e.originalValue&&(e.value=this.#e?.originalValue),this.dispatchEvent(new ee(this.#e.name,this.#e.value||""))}#l(e){let t=e.target;if(e.key==="Escape"){if(e.consume(),t.matches(".header-name devtools-editable-span"))t.value=this.#e?.name||"",this.#u(e);else if(t.matches(".header-value devtools-editable-span")&&(t.value=this.#e?.value||"",this.#i(e),this.#e?.originalName)){let o=this.#t.querySelector(".header-name devtools-editable-span");o.value=this.#e.originalName,this.#e.originalName="",o.dispatchEvent(new Event("input")),o.focus();return}t.blur()}}#u(e){let t=e.target,o=B(t.value);this.#r!==o&&(this.#r=o,O.ScheduledRender.scheduleRender(this,this.#s))}#i(e){let t=e.target,o=this.#e?.originalValue!==void 0&&!c(this.#e?.originalValue||"",t.value);this.#o!==o&&(this.#o=o,this.#e&&(this.#e.highlight=!1),O.ScheduledRender.scheduleRender(this,this.#s))}#g(e){if(!e.clipboardData)return;let t=e.target,o=e.clipboardData.getData("text/plain")||"",s=o.indexOf(":");if(s<1){t.value=o,e.preventDefault(),t.dispatchEvent(new Event("input",{bubbles:!0}));return}this.#e&&(this.#e.originalName=this.#e.name);let i=o.substring(s+1,o.length).trim(),a=o.substring(0,s);t.value=a,t.dispatchEvent(new Event("input"));let d=this.#t.querySelector(".header-value devtools-editable-span");d&&(d.focus(),d.value=i,d.dispatchEvent(new Event("input"))),e.preventDefault()}#f(e){if(!this.#e)return;e.stopPropagation(),e.preventDefault();let t=new Pe.ContextMenu.ContextMenu(e);t.clipboardSection().appendItem(x(k.copyValue),()=>{I.InspectorFrontendHost.InspectorFrontendHostInstance.copyText(this.#e?.value||""),I.userMetrics.actionTaken(I.UserMetrics.Action.NetworkPanelCopyValue)}),t.show()}};customElements.define("devtools-header-section-row",oe);var ie=(o=>(o[o.DISABLED=0]="DISABLED",o[o.ENABLED=1]="ENABLED",o[o.FORBIDDEN=2]="FORBIDDEN",o))(ie||{});var qe={};$(qe,{DEFAULT_VIEW:()=>ze,RequestHeaderSection:()=>ye,requestHeadersViewStyles:()=>W});import"../../../ui/kit/kit.js";import*as Se from"../../../core/i18n/i18n.js";import*as ge from"../../../core/platform/platform.js";import*as Ae from"../../../ui/legacy/legacy.js";import*as we from"../../../ui/lit/lit.js";import*as Me from"../../../ui/visual_logging/visual_logging.js";import*as Ve from"../forward/forward.js";var Ue=`@scope to (devtools-widget > *){:scope{display:block}devtools-header-section-row:last-of-type{margin-bottom:10px}devtools-header-section-row:first-of-type{margin-top:var(--sys-size-2)}.call-to-action{background-color:var(--sys-color-neutral-container);padding:var(--sys-size-5);border-radius:5px;margin:var(--sys-size-3)}.call-to-action-body{display:flex;gap:var(--sys-size-4);padding:var(--sys-size-4) 0;margin-left:var(--sys-size-1);border-left:var(--sys-size-2) solid var(--issue-color-yellow);padding-left:11px;line-height:var(--sys-size-9)}.call-to-action .explanation{font-weight:bold}.call-to-action code{font-size:90%}.call-to-action .example .comment::before{content:" — "}.link,
  .devtools-link{color:var(--sys-color-primary);text-decoration:underline;cursor:pointer;outline-offset:var(--sys-size-2)}.explanation .link{font-weight:normal}.inline-icon{margin-top:var(--sys-size-2)}@media (forced-colors: active){.link,
    .devtools-link{color:linktext;text-decoration-color:linktext}}}
/*# sourceURL=${import.meta.resolve("./RequestHeaderSection.css")} */`;var{render:ht,html:fe}=we,K={learnMore:"Learn more",provisionalHeadersAreShownDisableCache:"Provisional headers are shown. Disable cache to see full headers.",onlyProvisionalHeadersAre:"Only provisional headers are available because this request was not sent over the network and instead was served from a local cache, which doesn’t store the original request headers. Disable cache to see full request headers.",provisionalHeadersAreShown:"Provisional headers are shown."},pt=Se.i18n.registerUIStrings("panels/network/components/RequestHeaderSection.ts",K),ne=Se.i18n.getLocalizedString.bind(void 0,pt),ze=(r,e,t)=>{let o=r.headers;ht(fe`
    <style>${Ue}</style>
    ${r.isProvisionalHeaders?mt(r.isRequestCached):we.nothing}
    ${o.map(s=>fe`
      <devtools-header-section-row
        .data=${{header:s}}
        jslog=${Me.item("request-header").track({resize:!0})}
      ></devtools-header-section-row>
    `)}
  `,t)};function mt(r){let e,t="";return r?(e=ne(K.provisionalHeadersAreShownDisableCache),t=ne(K.onlyProvisionalHeadersAre)):e=ne(K.provisionalHeadersAreShown),fe`
    <div class="call-to-action">
      <div class="call-to-action-body">
        <devtools-icon class="inline-icon medium" name='warning-filled'></devtools-icon>
        <div class="explanation" title=${t}>
          ${e} <devtools-link href="https://developer.chrome.com/docs/devtools/network/reference/#provisional-headers" class="link">${ne(K.learnMore)}</devtools-link>
        </div>
      </div>
    </div>
  `}var ye=class extends Ae.Widget.Widget{#t=null;#e=[];#o;constructor(e,t=ze){super(e,{useShadowDom:!0}),this.#o=t}set toReveal(e){e&&(e.section===Ve.UIRequestLocation.UIHeaderSection.REQUEST&&this.#e.filter(t=>t.name===e.header?.toLowerCase()).forEach(t=>{t.highlight=!0}),this.requestUpdate())}set request(e){this.#t=e,this.#e=this.#t.requestHeaders().map(t=>({name:ge.StringUtilities.toLowerCaseString(t.name),value:t.value,valueEditable:2})),this.#e.sort((t,o)=>ge.StringUtilities.compare(t.name,o.name)),this.requestUpdate()}performUpdate(){this.#t&&this.#o({headers:this.#e,isProvisionalHeaders:this.#t.requestHeadersText()===void 0,isRequestCached:this.#t.cached()||this.#t.cachedInMemory()},void 0,this.contentElement)}};var Ge={};$(Ge,{DEFAULT_VIEW:()=>je,RequestTrustTokensView:()=>be,statusConsideredSuccess:()=>We});import"../../../ui/components/report_view/report_view.js";import"../../../ui/kit/kit.js";import*as Ee from"../../../core/i18n/i18n.js";import*as ke from"../../../core/sdk/sdk.js";import*as p from"../../../generated/protocol.js";import*as Fe from"../../../ui/legacy/legacy.js";import*as A from"../../../ui/lit/lit.js";import*as Ke from"../../../ui/visual_logging/visual_logging.js";var Be=`@scope to (devtools-widget > *){.code{font-family:var(--monospace-font-family);font-size:var(--monospace-font-size)}.issuers-list{display:flex;flex-direction:column;list-style-type:none;padding:0;margin:0}.status-icon{margin:0 0.3em var(--sys-size-2) 0;vertical-align:middle;&.failure{color:var(--icon-error)}&.success{color:var(--icon-checkmark-green)}}}
/*# sourceURL=${import.meta.resolve("./RequestTrustTokensView.css")} */`;var{html:P,render:vt}=A,u={parameters:"Parameters",type:"Type",refreshPolicy:"Refresh policy",issuers:"Issuers",topLevelOrigin:"Top level origin",issuer:"Issuer",result:"Result",status:"Status",numberOfIssuedTokens:"Number of issued tokens",success:"Success",failure:"Failure",theOperationsResultWasServedFrom:"The operation’s result was served from cache.",theOperationWasFulfilledLocally:"The operation was fulfilled locally, no request was sent.",theKeysForThisPSTIssuerAreUnavailable:"The keys for this PST issuer are unavailable. The issuer may need to be registered via the Chrome registration process.",aClientprovidedArgumentWas:"A client-provided argument was malformed or otherwise invalid.",eitherNoInputsForThisOperation:"Either no inputs for this operation are available or the output exceeds the operations quota.",theServersResponseWasMalformedOr:"The server’s response was malformed or otherwise invalid.",theOperationFailedForAnUnknown:"The operation failed for an unknown reason.",perSiteLimit:"Per-site issuer limit reached."},gt=Ee.i18n.registerUIStrings("panels/network/components/RequestTrustTokensView.ts",u),m=Ee.i18n.getLocalizedString.bind(void 0,gt);function _e(r,e,t){return!e||Array.isArray(e)&&e.length===0?A.nothing:P`
    <devtools-report-key>${r}</devtools-report-key>
    <devtools-report-value class=${t?"code":""}>
      ${Array.isArray(e)?P`
        <ul class="issuers-list">
            ${e.map(o=>P`<li>${o}</li>`)}
        </ul>`:e}
    </devtools-report-value>
  `}var ft=(r,e,t)=>r?P`
    <devtools-report-section-header>${m(u.result)}</devtools-report-section-header>
    <devtools-report-key>${m(u.status)}</devtools-report-key>
    <devtools-report-value>
      <span>
        <devtools-icon class="status-icon medium ${r==="Success"?"success":"failure"}"
        name=${r==="Success"?"check-circle":"cross-circle-filled"}>
        </devtools-icon>
        <strong>${m(r==="Success"?u.success:u.failure)}</strong>
        ${e?P` ${e}`:A.nothing}
      </span>
    </devtools-report-value>
    ${_e(m(u.numberOfIssuedTokens),t)}
    <devtools-report-divider></devtools-report-divider>
    `:A.nothing,yt=r=>!r||r.length===0?A.nothing:P`
    <devtools-report-section-header jslog=${Ke.pane("trust-tokens").track({resize:!0})}>
      ${m(u.parameters)}
    </devtools-report-section-header>
    ${r.map(e=>_e(e.name,e.value,e.isCode))}
    <devtools-report-divider></devtools-report-divider>
  `,je=(r,e,t)=>{vt(P`
    <style>${Be}</style>
    <devtools-report>
      ${yt(r.params)}
      ${ft(r.status,r.description,r.issuedTokenCount)}
    </devtools-report>
  `,t)},be=class extends Fe.Widget.Widget{#t=null;#e;constructor(e,t=je){super(e),this.#e=t}get request(){return this.#t}set request(e){this.#t!==e&&(this.#r(),this.#t=e,this.#o(),this.requestUpdate())}#o(){this.#t&&this.isShowing()&&this.#t.addEventListener(ke.NetworkRequest.Events.TRUST_TOKEN_RESULT_ADDED,this.requestUpdate,this)}#r(){this.#t&&this.#t.removeEventListener(ke.NetworkRequest.Events.TRUST_TOKEN_RESULT_ADDED,this.requestUpdate,this)}wasShown(){super.wasShown(),this.#o(),this.requestUpdate()}willHide(){super.willHide(),this.#r()}performUpdate(){if(!this.request)return;let e=this.request.trustTokenParams(),t=this.request.trustTokenOperationDoneEvent(),o={};e&&(o.params=[{name:m(u.type),value:e.operation.toString(),isCode:!0}],e.operation===p.Network.TrustTokenOperationType.Redemption&&o.params.push({name:m(u.refreshPolicy),value:e.refreshPolicy.toString(),isCode:!0}),e.issuers&&e.issuers.length>0&&o.params.push({name:m(u.issuers),value:e.issuers}),t?.topLevelOrigin&&o.params.push({name:m(u.topLevelOrigin),value:t.topLevelOrigin}),t?.issuerOrigin&&o.params.push({name:m(u.issuer),value:t.issuerOrigin})),t&&(o.status=We(t.status)?"Success":"Failure",o.description=St(t.status)??void 0,o.issuedTokenCount=t.type===p.Network.TrustTokenOperationType.Issuance?t.issuedTokenCount:void 0),this.#e(o,void 0,this.contentElement)}};function We(r){return r===p.Network.TrustTokenOperationDoneEventStatus.Ok||r===p.Network.TrustTokenOperationDoneEventStatus.AlreadyExists||r===p.Network.TrustTokenOperationDoneEventStatus.FulfilledLocally}function St(r){switch(r){case p.Network.TrustTokenOperationDoneEventStatus.Ok:return null;case p.Network.TrustTokenOperationDoneEventStatus.AlreadyExists:return m(u.theOperationsResultWasServedFrom);case p.Network.TrustTokenOperationDoneEventStatus.FulfilledLocally:return m(u.theOperationWasFulfilledLocally);case p.Network.TrustTokenOperationDoneEventStatus.InvalidArgument:return m(u.aClientprovidedArgumentWas);case p.Network.TrustTokenOperationDoneEventStatus.ResourceExhausted:return m(u.eitherNoInputsForThisOperation);case p.Network.TrustTokenOperationDoneEventStatus.BadResponse:return m(u.theServersResponseWasMalformedOr);case p.Network.TrustTokenOperationDoneEventStatus.MissingIssuerKeys:return m(u.theKeysForThisPSTIssuerAreUnavailable);case p.Network.TrustTokenOperationDoneEventStatus.FailedPrecondition:case p.Network.TrustTokenOperationDoneEventStatus.ResourceLimited:case p.Network.TrustTokenOperationDoneEventStatus.InternalError:case p.Network.TrustTokenOperationDoneEventStatus.Unauthorized:case p.Network.TrustTokenOperationDoneEventStatus.UnknownError:return m(u.theOperationFailedForAnUnknown);case p.Network.TrustTokenOperationDoneEventStatus.SiteIssuerLimit:return m(u.perSiteLimit)}}var ot={};$(ot,{EarlyHintsHeaderSection:()=>de,RESPONSE_HEADER_SECTION_DATA_KEY:()=>ae,ResponseHeaderSection:()=>ce});import*as j from"../../../core/common/common.js";import*as E from"../../../core/host/host.js";import*as V from"../../../core/i18n/i18n.js";import*as D from"../../../core/platform/platform.js";import*as Ye from"../../../core/text_utils/text_utils.js";import*as M from"../../../generated/protocol.js";import*as H from"../../../models/issues_manager/issues_manager.js";import*as L from"../../../models/persistence/persistence.js";import*as Qe from"../forward/forward.js";import*as Je from"../../sources/sources.js";import*as Xe from"../../../ui/components/buttons/buttons.js";import*as Ze from"../../../ui/legacy/legacy.js";import{html as _,nothing as wt,render as et}from"../../../ui/lit/lit.js";import*as ue from"../../../ui/visual_logging/visual_logging.js";var De=`:host{display:block}devtools-header-section-row:last-of-type{margin-bottom:var(--sys-size-5)}devtools-header-section-row:first-of-type{margin-top:var(--sys-size-5)}.add-header-button{margin:var(--sys-size-5) 0 var(--sys-size-5) var(--sys-size-4)}devtools-header-section-row + .add-header-button{margin-top:calc(-1 * var(--sys-size-3))}
/*# sourceURL=${import.meta.resolve("./ResponseHeaderSection.css")} */`;var b={addHeader:"Add header",chooseThisOptionIfTheResourceAnd:"Choose this option if the resource and the document are served from the same site.",onlyChooseThisOptionIfAn:"Only choose this option if an arbitrary website including this resource does not impose a security risk.",thisDocumentWasBlockedFrom:"The document was blocked from loading in a popup opened by a sandboxed iframe because this document specified a cross-origin opener policy.",toEmbedThisFrameInYourDocument:"To embed this frame in your document, the response needs to enable the cross-origin embedder policy by specifying the following response header:",toUseThisResourceFromADifferent:"To use this resource from a different origin, the server needs to specify a cross-origin resource policy in the response headers:",toUseThisResourceFromADifferentOrigin:"To use this resource from a different origin, the server may relax the cross-origin resource policy response header:",toUseThisResourceFromADifferentSite:"To use this resource from a different site, the server may relax the cross-origin resource policy response header:"},tt=V.i18n.registerUIStrings("panels/network/components/ResponseHeaderSection.ts",b),kt=V.i18n.getLocalizedString.bind(void 0,tt),N=V.i18n.getLazilyComputedLocalizedString.bind(void 0,tt),ae="ResponseHeaderSection",le=class extends HTMLElement{shadow=this.attachShadow({mode:"open"});headerDetails=[];setHeaders(e){e.sort(function(t,o){return D.StringUtilities.compare(t.name.toLowerCase(),o.name.toLowerCase())}),this.headerDetails=e.map(t=>({name:D.StringUtilities.toLowerCaseString(t.name),value:t.value.replace(/\s/g," ")}))}highlightHeaders(e){e.toReveal?.section===Qe.UIRequestLocation.UIHeaderSection.RESPONSE&&this.headerDetails.filter(t=>c(t.name,e.toReveal?.header?.toLowerCase())).forEach(t=>{t.highlight=!0})}},de=class extends le{#t;set data(e){this.#t=e.request,this.setHeaders(this.#t.earlyHintsHeaders),this.highlightHeaders(e),this.#e()}#e(){this.#t&&et(_`
      <style>${De}</style>
      ${this.headerDetails.map(e=>_`
        <devtools-header-section-row .data=${{header:e}}></devtools-header-section-row>
      `)}
    `,this.shadow,{host:this})}};customElements.define("devtools-early-hints-header-section",de);var ce=class extends le{#t;#e=[];#o=null;#r=[];#s=0;set data(e){this.#t=e.request,this.#s=L.NetworkPersistenceManager.NetworkPersistenceManager.isForbiddenNetworkUrl(this.#t.url())?2:0;let t=this.#t.sortedResponseHeaders.concat(this.#t.setCookieHeaders);this.setHeaders(t);let o=[];if(this.#t.wasBlocked()){let n=bt.get(this.#t.blockedReason());if(n){if(H.RelatedIssue.hasIssueOfCategory(this.#t,H.Issue.IssueCategory.CROSS_ORIGIN_EMBEDDER_POLICY,H.IssuesManager.IssuesManager.instance())){let v=()=>{E.userMetrics.issuesPanelOpenedFrom(E.UserMetrics.IssueOpener.LEARN_MORE_LINK_COEP),this.#t&&H.RelatedIssue.reveal(this.#t,H.IssuesManager.IssuesManager.instance(),H.Issue.IssueCategory.CROSS_ORIGIN_EMBEDDER_POLICY)};n.blockedDetails&&(n.blockedDetails.reveal=v)}o.push(n)}}function s(n,v){let l=0,g=0,T=[];for(;l<n.length&&g<v.length;)n[l].name<v[g].name?T.push({...n[l++],headerNotSet:!1}):n[l].name>v[g].name?T.push({...v[g++],headerNotSet:!0}):T.push({...v[g++],...n[l++],headerNotSet:!1});for(;l<n.length;)T.push({...n[l++],headerNotSet:!1});for(;g<v.length;)T.push({...v[g++],headerNotSet:!0});return T}this.headerDetails=s(this.headerDetails,o);let i=this.#t.blockedResponseCookies(),a=new Map(i?.map(n=>[n.cookieLine.replace(/\s/g," "),n.blockedReasons]));for(let n of this.headerDetails)if(n.name==="set-cookie"&&n.value){let v=a.get(n.value);v&&(n.setCookieBlockedReasons=v)}this.highlightHeaders(e);let d=this.#t.getAssociatedData(ae);d?this.#e=d:(this.#e=this.headerDetails.map(n=>({name:n.name,value:n.value,originalValue:n.value,valueEditable:this.#s})),this.#a()),this.#h(),this.#t.setAssociatedData(ae,this.#e),this.#i()}#n(){this.#t&&(this.#s=L.NetworkPersistenceManager.NetworkPersistenceManager.isForbiddenNetworkUrl(this.#t.url())?2:0,this.#e=this.headerDetails.map(e=>({name:e.name,value:e.value,originalValue:e.value,valueEditable:this.#s})),this.#a(),this.#t.setAssociatedData(ae,this.#e))}async#h(){if(this.#t){if(this.#o=L.NetworkPersistenceManager.NetworkPersistenceManager.instance().getHeadersUISourceCodeFromUrl(this.#t.url()),!this.#o){this.#n(),this.#i();return}try{let e=await this.#o.requestContentData().then(Ye.ContentData.ContentData.contentDataOrEmpty);if(this.#r=JSON.parse(e.text||"[]"),!this.#r.every(L.NetworkPersistenceManager.isHeaderOverride))throw new Error("Type mismatch after parsing");j.Settings.Settings.instance().resolve(L.NetworkPersistenceManager.persistenceNetworkOverridesEnabledSettingDescriptor).get()&&this.#s===0&&(this.#s=1);for(let t of this.#e)t.valueEditable=this.#s}catch{console.error("Failed to parse",this.#o?.url()||"source code file","for locally overriding headers."),this.#n()}finally{this.#i()}}}#a(){if(!this.#t||this.#t.originalResponseHeaders.length===0)return;let e=this.#t.originalResponseHeaders.map(s=>({name:D.StringUtilities.toLowerCaseString(s.name),value:s.value.replace(/\s/g," ")}));e.sort(function(s,i){return D.StringUtilities.compare(s.name,i.name)});let t=0,o=0;for(;t<this.headerDetails.length;){let s=this.headerDetails[t].name,i=this.headerDetails[t].value||"",a=this.headerDetails[t].headerNotSet;for(;t<this.headerDetails.length-1&&this.headerDetails[t+1].name===s;)t++,i+=`, ${this.headerDetails[t].value}`;for(;o<e.length&&e[o].name<s;)o++;if(o<e.length&&e[o].name===s){let d=e[o].value;for(;o<e.length-1&&e[o+1].name===s;)o++,d+=`, ${e[o].value}`;o++,s!=="set-cookie"&&!a&&!c(i,d)&&this.#e.filter(n=>c(n.name,s)).forEach(n=>{n.isOverride=!0})}else s!=="set-cookie"&&!a&&this.#e.filter(d=>c(d.name,s)).forEach(d=>{d.isOverride=!0});t++}this.#e.filter(s=>s.name==="set-cookie").forEach(s=>{this.#t?.originalResponseHeaders.find(i=>D.StringUtilities.toLowerCaseString(i.name)==="set-cookie"&&c(i.value,s.value))===void 0&&(s.isOverride=!0)})}#p(e){let t=e.target;if(t.dataset.index===void 0)return;let o=Number(t.dataset.index);B(e.headerName)&&(this.#l(e.headerName,e.headerValue,o),E.userMetrics.actionTaken(E.UserMetrics.Action.HeaderOverrideHeaderEdited))}#d(e){let t=L.NetworkPersistenceManager.NetworkPersistenceManager.instance().rawPathFromUrl(e,!0),o=t.lastIndexOf("/");return j.ParsedURL.ParsedURL.substring(t,o+1)}#c(){this.#o?.setWorkingCopy(JSON.stringify(this.#r,null,2)),this.#o?.commitWorkingCopy()}#m(e,t,o){for(let s=this.#r.length-1;s>=0;s--){let i=this.#r[s];if(i.applyTo!==e)continue;let a=i.headers.findIndex(d=>c(d.name,t)&&c(d.value,o));if(!(a<0)){i.headers.splice(a,1),i.headers.length===0&&this.#r.splice(s,1);return}}}#v(e){let t=e.target;if(t.dataset.index===void 0||!this.#t)return;let o=Number(t.dataset.index),s=this.#d(this.#t.url());this.#m(s,e.headerName,e.headerValue),this.#c(),this.#e[o].isDeleted=!0,this.#i(),E.userMetrics.actionTaken(E.UserMetrics.Action.HeaderOverrideHeaderRemoved)}#l(e,t,o){if(!this.#t)return;this.#t.originalResponseHeaders.length===0&&(this.#t.originalResponseHeaders=this.#t.sortedResponseHeaders.map(l=>({...l})));let s=this.#e[o].name,i=this.#e[o].value;this.#e[o].name=e,this.#e[o].value=t;let a=[];e==="set-cookie"?a.push({name:e,value:t,valueEditable:this.#s}):a=this.#e.filter(l=>c(l.name,e)&&(!c(l.value,l.originalValue)||l.isOverride));let d=this.#d(this.#t.url()),n=null,[v]=this.#r.slice(-1);if(v?.applyTo===d?n=v:(n={applyTo:d,headers:[]},this.#r.push(n)),e==="set-cookie"){let l=n.headers.findIndex(g=>c(g.name,s)&&c(g.value,i));l>=0&&n.headers.splice(l,1)}else n.headers=n.headers.filter(l=>!c(l.name,e));if(!c(this.#e[o].name,s)){for(let l=0;l<n.headers.length;++l)if(c(n.headers[l].name,s)&&c(n.headers[l].value,i)){n.headers.splice(l,1);break}}for(let l of a)n.headers.push({name:l.name,value:l.value||""});n.headers.length===0&&this.#r.pop(),this.#c()}#u(){this.#e.push({name:D.StringUtilities.toLowerCaseString(V.i18n.lockedString("header-name")),value:V.i18n.lockedString("header value"),isOverride:!0,nameEditable:!0,valueEditable:1});let e=this.#e.length-1;this.#l(this.#e[e].name,this.#e[e].value||"",e),this.#i();let t=this.shadow.querySelectorAll("devtools-header-section-row"),[o]=Array.from(t).slice(-1);o?.focus(),E.userMetrics.actionTaken(E.UserMetrics.Action.HeaderOverrideHeaderAdded)}#i(){if(!this.#t)return;let e=this.#e.map((t,o)=>({...this.headerDetails[o],...t,isResponseHeader:!0}));et(_`
      <style>${De}</style>
      ${e.map((t,o)=>_`
        <devtools-header-section-row
            .data=${{header:t}}
            @headeredited=${this.#p}
            @headerremoved=${this.#v}
            @enableheaderediting=${this.#g}
            data-index=${o}
            jslog=${ue.item("response-header")}
        ></devtools-header-section-row>
      `)}
      ${this.#s===1?_`
        <devtools-button
          class="add-header-button"
          .variant=${Xe.Button.Variant.OUTLINED}
          .iconName=${"plus"}
          @click=${this.#u}
          jslog=${ue.action("add-header").track({click:!0})}>
          ${kt(b.addHeader)}
        </devtools-button>
      `:wt}
    `,this.shadow,{host:this})}async#g(){if(!this.#t)return;E.userMetrics.actionTaken(E.UserMetrics.Action.HeaderOverrideEnableEditingClicked);let e=this.#t.url(),t=L.NetworkPersistenceManager.NetworkPersistenceManager.instance();t.project()?(j.Settings.Settings.instance().resolve(L.NetworkPersistenceManager.persistenceNetworkOverridesEnabledSettingDescriptor).set(!0),await t.getOrCreateHeadersUISourceCodeFromUrl(e)):Ze.InspectorView.InspectorView.instance().displaySelectOverrideFolderInfobar(async()=>{await Je.SourcesNavigator.OverridesNavigatorView.setupNewWorkspace(),await t.getOrCreateHeadersUISourceCodeFromUrl(e)})}};customElements.define("devtools-response-header-section",ce);var bt=new Map([[M.Network.BlockedReason.CoepFrameResourceNeedsCoepHeader,{name:D.StringUtilities.toLowerCaseString("cross-origin-embedder-policy"),value:null,blockedDetails:{explanation:N(b.toEmbedThisFrameInYourDocument),examples:[{codeSnippet:"Cross-Origin-Embedder-Policy: require-corp"}],link:{url:"https://web.dev/coop-coep/"}}}],[M.Network.BlockedReason.CorpNotSameOriginAfterDefaultedToSameOriginByCoep,{name:D.StringUtilities.toLowerCaseString("cross-origin-resource-policy"),value:null,blockedDetails:{explanation:N(b.toUseThisResourceFromADifferent),examples:[{codeSnippet:"Cross-Origin-Resource-Policy: same-site",comment:N(b.chooseThisOptionIfTheResourceAnd)},{codeSnippet:"Cross-Origin-Resource-Policy: cross-origin",comment:N(b.onlyChooseThisOptionIfAn)}],link:{url:"https://web.dev/coop-coep/"}}}],[M.Network.BlockedReason.CoopSandboxedIframeCannotNavigateToCoopPage,{name:D.StringUtilities.toLowerCaseString("cross-origin-opener-policy"),value:null,headerValueIncorrect:!1,blockedDetails:{explanation:N(b.thisDocumentWasBlockedFrom),examples:[],link:{url:"https://web.dev/coop-coep/"}}}],[M.Network.BlockedReason.CorpNotSameSite,{name:D.StringUtilities.toLowerCaseString("cross-origin-resource-policy"),value:null,headerValueIncorrect:!0,blockedDetails:{explanation:N(b.toUseThisResourceFromADifferentSite),examples:[{codeSnippet:"Cross-Origin-Resource-Policy: cross-origin",comment:N(b.onlyChooseThisOptionIfAn)}],link:null}}],[M.Network.BlockedReason.CorpNotSameOrigin,{name:D.StringUtilities.toLowerCaseString("cross-origin-resource-policy"),value:null,headerValueIncorrect:!0,blockedDetails:{explanation:N(b.toUseThisResourceFromADifferentOrigin),examples:[{codeSnippet:"Cross-Origin-Resource-Policy: same-site",comment:N(b.chooseThisOptionIfTheResourceAnd)},{codeSnippet:"Cross-Origin-Resource-Policy: cross-origin",comment:N(b.onlyChooseThisOptionIfAn)}],link:null}}]]);export{Ne as DirectSocketConnectionView,He as EditableSpan,$e as HeaderSectionRow,qe as RequestHeaderSection,Ge as RequestTrustTokensView,ot as ResponseHeaderSection};
