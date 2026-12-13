# Data contract for the site (all paths relative to web/)
- data/tracks.json  real trajectories: {dt:0.2, unit_m:0.1, duration, extent:{x0,x1,y0,y1,G}, tracks:[{id,c(VisDrone class: 0/1 person,3 car,4 van,5 truck,8 bus,9 motorcycle),o,d(NW|SE|BRIDGE|null),t0(s),x[],y[] (integers, 0.1 m, ENU; sample i is at t0+i*dt)}]}
- data/ortho.jpg    vehicle-free ortho covering `extent` (north up; pixel = (x-x0)/G, (y1-y)/G)
- data/sim_<scenario>.json  simulated trajectories, SAME schema as tracks.json plus top-level {scenario, label_pt, assumptions_pt[]}
- data/sim_index.json  [{file, scenario, label_pt, summary:{...numbers...}, range:{...}}]
- data/sim_changes.json  physical changes per scenario, drawn under the simulated vehicles (scripts/export_changes.py): {extent, legend:{kind:label_pt}, scenarios:{<scenario>:{summary_pt, demand_scale, features:[{kind: crossing_new(line = walking axis, width)|crossing_removed(polygon)|stop_new|stop_removed(line)|keep_clear(polygon)|detector(line, width = lane band)|line_dashed(line, dash_m), label, tag?, arm?, outside? (beyond the ortho)}]}}}
- data/zones.json   copy of analysis/map/zones_enu.json (lane map, boxes, crossings) for overlays
- data/events.json  per-claim event lists for animated highlights (solid-line crossings: tid,t,s,dir,legal; box blocks; ring queue episodes)
- content/pt.json   all text, European Portuguese:
  {meta:{title,subtitle,date,location,footage}, summary:[paragraph,...],
   findings:[{id, title, plain (2-4 sentences, no jargon), status: "provado"|"parcialmente provado"|"não provado", numbers:[{label,value}], media:[{type:"video"|"image",src,caption}], details_md, limits_md}],
   method_md, standards_md, simulation_md, recommendations:[{title,plain,basis: "medido"|"modelo"|"norma", details_md}], glossary:[{term,def}]}
- media/  evidence clips (h264 mp4, <25 MB each) and images
- pt.json also carries (added by the text agent, the site must render them): flows_md, limits_md, missing_md ("o que faltaria para provar"), meta.url, meta.notice
- data/notes.json  annotated maps (scripts/dimensions.py): {<key: C6|overview>: {view:{x0,x1,y0,y1}, notes:[{n, title, text, level: bad|warn|info, finding?, at:[x,y] (marker), shapes:[{type: line|poly, pts:[[x,y]...], arrows?, label?, lpos?, ghost?}]}]}}
- pt.json also carries revisions:[{version, date, changes:[text]}] (newest first; footer + PDF page) and findings[].figure {src (relative to analysis/report), caption} used only by the PDF.
