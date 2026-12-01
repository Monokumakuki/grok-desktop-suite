const faces = [
  ['open','wink','smile'], ['soft','soft','fang'], ['soft','soft','pout'],
  ['wide','wide','o'], ['smile','smile','smile'], ['sad','sad','sad'],
  ['sleep','sleep','o'], ['wide','open','dot'], ['open','soft','skeptic'], ['bold','bold','fang']
];
const namespace = 'http://www.w3.org/2000/svg';
function shape(parent, name, values) {
  const svg = document.createElementNS(namespace, name);
  for (const [key,value] of Object.entries(values)) svg.setAttribute(key,value);
  parent.append(svg);
}
function drawFace(layer, index) {
  layer.replaceChildren();
  if (index == null) return;
  const [left,right,mouth] = faces[index];
  const eye = (kind,cx,cy,angle,cover) => {
    if (kind === 'open') return;
    const group = document.createElementNS(namespace,'g');
    group.setAttribute('transform','translate('+cx+' '+cy+') rotate('+angle+')');
    const line='#211825', skin='url(#eyeSkin)';
    shape(layer,'path',{d:cover,fill:skin});
    layer.append(group);
    const stroke=(d,width=13)=>shape(group,'path',{d,fill:'none',stroke:line,'stroke-width':width,'stroke-linecap':'round'});
    if (kind==='wink'||kind==='smile') {
      stroke(kind==='wink'?'M-72 -32 Q0 -67 60 -34':'M-72 -29 Q0 -66 60 -33',18);
      return;
    }
    const top=({wide:-42,bold:-27,soft:-12,sad:-18,sleep:21})[kind];
    shape(group,'path',{d:'M-53 '+top+' Q0 '+(top-7)+' 53 '+top+' Q60 61 0 61 Q-60 62 -53 '+top+' Z',fill:'url(#irisTone)',stroke:line,'stroke-width':8});
    shape(group,'ellipse',{cx:-8,cy:top+12,rx:22,ry:13,fill:'#fffaf6',opacity:kind==='sleep'?.49:1});
    if (kind!=='sleep') shape(group,'ellipse',{cx:5,cy:43,rx:23,ry:12,fill:'#a4bbfa'});
    const lid=kind==='bold'?'M-56 -37 L53 -15':kind==='sad'?'M-56 -14 Q6 -13 53 -29':'M-57 '+top+' Q0 '+(top-8)+' 57 '+top;
    stroke(lid,15);
    if(kind==='sad')shape(group,'ellipse',{cx:-34,cy:58,rx:19,ry:8,fill:'#ccecff',stroke:'#7ea7d3','stroke-width':3});
  };
  // The surrounding hair and silhouette always come from the approved idle PNG.
  eye(left,510,737,-3,'M447 698 Q508 680 566 692 L580 703 C580 740 583 796 526 803 C470 804 453 768 456 730 Z');
  eye(right,768,765,11,'M704 713 Q785 720 838 737 L831 778 C821 815 802 834 760 829 C720 825 698 796 702 756 Z');
  shape(layer,'ellipse',{cx:622,cy:824,rx:42,ry:28,fill:'url(#mouthSkin)'});
  const ink='#843e47';
  const lines={smile:'M605 819 Q622 837 638 820',fang:'M602 819 Q627 838 644 813',pout:'M611 825 Q622 816 632 825',sad:'M605 823 Q613 812 622 822 Q632 813 640 822',skeptic:'M613 826 L632 821'};
  if (mouth==='dot'||mouth==='o')shape(layer,'ellipse',{cx:622,cy:824,rx:mouth==='dot'?7:10,ry:mouth==='dot'?4:12,fill:mouth==='dot'?'#d7866c':'#ac5661'});
  else shape(layer,'path',{d:lines[mouth],fill:'none',stroke:ink,'stroke-width':6,'stroke-linecap':'round'});
  if(mouth==='fang')shape(layer,'path',{d:'M635 819 L642 815 L639 827 Z',fill:'#fff5e8'});
}

