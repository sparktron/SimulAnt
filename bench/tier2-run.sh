#!/bin/bash
# usage: bench/tier2-run.sh <label> <repo-root> [ticks]   (seeds p1 p2 p3 plus p4 p5 p6)
label=$1; root=$2; ticks=${3:-8000}
mkdir -p /tmp/claude-1000/s/735027438658/scratchpad/$label
for s in p1 p2 p3 p4 p5 p6; do
  node "$(dirname "$0")/tier2-ab.mjs" "$root" $s $ticks /tmp/claude-1000/s/735027438658/scratchpad/$label/$s.json &
done
wait
node -e '
const fs=require("fs"),d=process.argv[1];const rows=[];
for(const f of fs.readdirSync(d).sort())rows.push(JSON.parse(fs.readFileSync(d+"/"+f)));
const keys=["ants","eggsLaid","successions","queenDeaths","queenHealthMean","delivered","births","deaths","combat"];
for(const col of [0,1]){const o={};for(const k of keys)o[k]=+(rows.reduce((a,r)=>a+r.colonies[col][k],0)/rows.length).toFixed(2);console.log(col?"red  ":"black",JSON.stringify(o));}
' /tmp/claude-1000/s/735027438658/scratchpad/$label
