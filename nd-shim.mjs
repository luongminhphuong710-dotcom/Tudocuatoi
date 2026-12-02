export default function ndarray(data, shape, stride, offset){
  shape = shape || [data.length];
  if(!stride){stride=new Array(shape.length);let s=1;for(let i=shape.length-1;i>=0;i--){stride[i]=s;s*=shape[i]}}
  offset = offset || 0;
  const idx = (a)=>{let k=offset;for(let i=0;i<a.length;i++)k+=a[i]*stride[i];return k};
  return {data,shape,stride,offset,dimension:shape.length,
    get size(){return shape.reduce((a,b)=>a*b,1)},
    index(...a){return idx(a)},
    get(...a){return data[idx(a)]},
    set(...a){const v=a.pop();data[idx(a)]=v;return v}};
}
