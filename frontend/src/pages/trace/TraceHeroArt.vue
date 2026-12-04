<template>
  <svg class="illustration" aria-hidden="true" viewBox="0 0 520 340">
    <defs>
      <linearGradient id="shell" x1="0" x2="1" y1="0" y2="1">
        <stop stop-color="var(--app-primary-soft)"></stop>
        <stop offset="1" stop-color="var(--app-accent)"></stop>
      </linearGradient>
      <pattern height="9" id="dots" patternUnits="userSpaceOnUse" width="9">
        <circle cx="2" cy="2" fill="var(--app-divider)" opacity=".5" r=".8"></circle>
      </pattern>
    </defs>
    <g fill="none" opacity=".24" stroke="var(--app-accent)">
      <circle cx="276" cy="167" r="142" stroke-dasharray="2 8"></circle>
      <circle cx="276" cy="167" r="114"></circle>
      <path d="M46 167h460M276 7v326" stroke-dasharray="3 6"></path>
      <circle cx="276" cy="167" r="150" stroke-dasharray="32 6 4 6"></circle>
    </g>
    <g
      stroke="var(--app-sidebar)"
      stroke-linejoin="round"
      stroke-width="2.1"
      transform="rotate(-13 270 171)"
    >
      <g fill="url(#shell)">
        <path
          d="M165 129C198 96 250 83 292 100C330 113 360 146 357 181C354 214 323 241 286 246C250 251 218 233 199 210L217 192C245 219 275 224 302 213C322 204 332 186 326 167C318 142 294 129 270 128C240 126 216 141 195 161Z"
        ></path>
        <path
          d="M164 129C145 116 115 119 93 131L56 120L79 142L59 154L91 153C105 174 133 182 160 173C174 169 188 162 195 161L179 141Z"
        ></path>
        <path
          d="M201 208C182 224 161 241 151 260C166 258 186 249 202 239L187 271C212 265 231 246 233 232Z"
        ></path>
      </g>
      <path
        d="M163 132Q175 149 159 173M185 116Q207 132 195 161M212 104Q237 111 230 139M245 99Q267 110 267 128M277 99Q296 111 299 136M310 111Q328 127 319 153M339 137Q347 155 328 169M356 170Q352 189 326 190M348 203Q328 219 308 210M322 231Q301 239 283 217M288 246Q270 239 259 218M250 242Q235 231 233 210"
        fill="none"
      ></path>
      <path
        d="M93 131Q130 135 160 160M101 164Q135 169 150 155"
        fill="none"
        stroke-width="1.3"
      ></path>
      <path
        d="M166 130C200 96 250 83 292 100C330 113 360 146 357 181C354 214 323 241 286 246C250 251 218 233 199 210L217 192C245 219 275 224 302 213C322 204 332 186 326 167C318 142 294 129 270 128C240 126 216 141 195 161Z"
        fill="url(#dots)"
        stroke="none"
      ></path>
      <circle cx="104" cy="143" fill="var(--app-sidebar)" r="6"></circle>
      <circle cx="102" cy="141" fill="var(--app-surface)" r="1.6" stroke="none"></circle>
      <g fill="none" stroke="var(--app-accent)" stroke-linecap="round" stroke-width="1.7">
        <path d="M99 132C46 89 58 41 111 28C163 15 220 43 242 72"></path>
        <path d="M95 139C38 131 16 96 41 64C63 36 121 40 150 57"></path>
        <path
          d="M120 173q-10 24-36 33m55-28q-7 26-28 40m47-41q3 25-12 45m32-55q15 24 5 40M211 147q-9 19 8 34m16-44q-5 23 13 35m14-43q-2 22 20 33m11-25q-1 19 15 27"
        ></path>
      </g>
    </g>
    <g fill="none" opacity=".6" stroke="var(--app-sidebar-text)">
      <path d="M387 60h38M36 295v-10h10"></path>
      <circle cx="436" cy="60" r="3"></circle>
    </g>
  </svg>
</template>
