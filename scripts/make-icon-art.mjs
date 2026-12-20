// The drawing the final icon (build/icon.svg) was made from. It needs the icon helper (house.mjs)
// that is not in this repo, so it is kept for reference and is not part of the build.
import { icon } from '../../kit/house.mjs';
import fs from 'fs';
// Round 7: C2 untouched except the grey back item, which hints at a chat bubble more quietly than C5's long tail.
const g=(id,a,b,x1,y1,x2,y2)=>`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const rr=(x,y,w,h,r,f)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}"/>`;
const defs=g('st','#f2f4f8','#9aa2b4',200,250,700,600)+g('ac','#ffd166','#f0a93c',0,400,0,700)+g('ac2','#ffd166','#f0a93c',0,250,0,520);
const out=(id,art)=>fs.writeFileSync(`justpeek-${id}.svg`,icon(defs,art));
const x=222,y=250,w=500,h=360,r=38,B=y+h;
// the rounded card's outline from the bottom-left corner's end, clockwise round to the bottom edge; each option closes the bottom-left
const head=`M${x} ${y+r} Q${x} ${y} ${x+r} ${y} H${x+w-r} Q${x+w} ${y} ${x+w} ${y+r} V${B-r} Q${x+w} ${B} ${x+w-r} ${B}`;
const back={
 // c6: a short soft tail: the bottom-left corner swells down into a small rounded curl
 c6:`<path d="${head} H${x+104} Q${x+46} ${B+4} ${x+20} ${B+38} Q${x+9} ${B+54} ${x+2} ${B+44} Q${x} ${B+38} ${x} ${B+12} V${y+r}Z" fill="url(#st)"/>`,
 // c7: the same rounded card with a small notch: a short rounded triangle under the bottom edge, set in from the left
 c7:`<path d="${head} H${x+150} L${x+92} ${B+52} Q${x+82} ${B+62} ${x+80} ${B+48} L${x+76} ${B} H${x+r} Q${x} ${B} ${x} ${B-r} V${y+r}Z" fill="url(#st)"/>`,
 // c8: only the bottom-left corner is square, the way a message bubble points at its sender
 c8:`<path d="${head} H${x} V${y+r}Z" fill="url(#st)"/>`,
};
const top=`${rr(246,274,452,200,24,'url(#ac2)')}
${rr(246,500,330,34,17,'#33333f')}
${rr(246,552,210,28,14,'#6f748c')}`;
const card=`<g transform="rotate(-5 600 700)">
${rr(380,560,420,190,34,'#ffffff')}
${rr(404,584,142,142,22,'url(#ac)')}
${rr(570,600,200,30,15,'#33333f')}
${rr(570,652,160,26,13,'#9aa2b4')}
${rr(570,694,100,24,12,'#9aa2b4')}
</g>`;
const T=`translate(512 512) scale(0.95) translate(-512 -512) translate(0 -15)`;
for (const k in back) out(k,`<g transform="${T}">${back[k]}${top}${card}</g>`);
