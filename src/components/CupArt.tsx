import React from 'react';

// Original vector artwork. No WebGL context, font downloads or animation loop on the home screen.
export function CupArt() {
  return (
    <svg aria-hidden="true" className="ff-cup" viewBox="0 0 220 250" fill="none">
      <defs>
        <linearGradient id="cup-gold">
          <stop stopColor="#9d4c07"/><stop offset=".11" stopColor="#ffbe2b"/>
          <stop offset=".28" stopColor="#fff9bd"/><stop offset=".43" stopColor="#f7ad25"/>
          <stop offset=".62" stopColor="#ad5003"/><stop offset=".85" stopColor="#ffce56"/>
          <stop offset="1" stopColor="#fff5ad"/>
        </linearGradient>
        <radialGradient id="cup-orb" cx=".32" cy=".2" r=".83">
          <stop stopColor="#fffde8"/><stop offset=".35" stopColor="#ffdf74"/>
          <stop offset=".75" stopColor="#e18810"/><stop offset=".93" stopColor="#9c4105"/>
          <stop offset="1" stopColor="#ffc138"/>
        </radialGradient>
        <linearGradient id="cup-dark" x2="1" y2=".65">
          <stop stopColor="#ffdf78"/><stop offset=".45" stopColor="#974606"/>
          <stop offset="1" stopColor="#512507"/>
        </linearGradient>
        <linearGradient id="cup-base">
          <stop stopColor="#061328"/><stop offset=".3" stopColor="#39638b"/>
          <stop offset=".62" stopColor="#09172d"/><stop offset="1" stopColor="#18416a"/>
        </linearGradient>
        <clipPath id="gold-sphere"><circle cx="110" cy="73" r="53"/></clipPath>
        <path id="cup-arm" d="M92 151C40 134 21 90 26 63L59 75L62 86L36 77Q41 119 97 139Z"/>
        <path id="glint" d="M0-14L2-2L13 0L2 2L0 14L-2 2L-13 0L-2-2Z" fill="#fffcec"/>
      </defs>
      <ellipse cx="110" cy="229" rx="91" ry="10" fill="#020911" opacity=".54"/>
      <g fill="url(#cup-gold)" stroke="#ffe594" strokeWidth="1.2">
        <use href="#cup-arm"/><use href="#cup-arm" transform="translate(220) scale(-1 1)"/>
      </g>
      <circle cx="110" cy="73" r="53" fill="url(#cup-orb)" stroke="#ffeca8" strokeWidth="2"/>
      <g clipPath="url(#gold-sphere)" stroke="#9a5009" strokeOpacity=".65" strokeWidth="1.5">
        <path d="M54 77L68 70L88 76L104 58L100 36L78 26M100 36L124 24L142 39L131 61L104 58L88 76L98 99L121 108L145 91L131 61L153 56L171 73M98 99L77 111L64 92L68 70L63 52M121 108L117 127M145 91L166 85"/>
        <path fill="url(#cup-dark)" d="M88 76L104 58L131 61L139 80L119 97L98 99Z M100 36L78 26L81 16L121 14L124 24Z M142 39L162 33L171 73L153 56L131 61Z M54 77L68 70L64 92L77 111L52 102Z M121 108L145 91L160 98L138 120L117 127Z"/>
      </g>
      <path fill="url(#cup-gold)" stroke="#ffe995" d="M45 82Q110 159 175 82Q164 122 131 156Q109 181 148 201H72Q108 180 88 155Q53 117 45 82Z"/>
      <path fill="url(#cup-dark)" d="M56 101Q105 154 146 123L113 164L110 187L92 198Q129 164 56 101Z"/>
      <path d="M167 98Q135 137 95 147M78 119Q130 165 81 197" stroke="#fff2ad" strokeWidth="3"/>
      <path d="M73 194H147L158 219H62Z" fill="url(#cup-base)" stroke="url(#cup-gold)" strokeWidth="3"/>
      <path d="M73 191H147L152 198H68Z M61 217H159L166 228H54Z" fill="url(#cup-gold)"/>
      <path d="M92 204H128V212H92Z" fill="url(#cup-gold)"/>
      <use href="#glint" x="78" y="31" className="ff-glint"/>
      <use href="#glint" x="158" y="112"/>
      <use href="#glint" x="66" y="218"/>
    </svg>
  );
}
