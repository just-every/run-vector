import {useLayoutEffect,useId,useState,type RefObject} from 'react';
import type {RoadmapDependency,RoadmapProject} from './schema';

type Mark = {left:number;top:number;width:number;height:number;diamond:boolean};

export function dependencyKey(edge:RoadmapDependency) {
  return [edge.blockingProjectId,edge.blockedProjectId,edge.kind].join(':');
}

function connectorPath(from:Mark,to:Mark,derived:boolean) {
  const inset=derived?11:4;
  const fromX=from.left+(from.diamond?from.width/2+(derived?5:-5):from.width-inset);
  const toX=to.left+(to.diamond?to.width/2+(derived?5:-5):inset);
  const down=from.top<to.top;
  const fromY=from.top+(down?from.height:0),toY=to.top+(down?0:to.height);
  // Separate the horizontal runs when both kinds connect the same marks.
  const laneY=(fromY+toY)/2+(derived?9:-9);
  return `M ${fromX} ${fromY} V ${laneY} H ${toX} V ${toY}`;
}

export function DependencyLines({canvas,edges,projects}:{
  canvas:RefObject<HTMLDivElement|null>;
  edges:RoadmapDependency[];
  projects:ReadonlyMap<string,RoadmapProject>;
}) {
  const marker=useId();
  const [marks,setMarks]=useState<Map<string,Mark>>(()=>new Map());
  useLayoutEffect(()=>{
    const element=canvas.current;
    if(!element)return;
    const rows=[...element.querySelectorAll<HTMLElement>('.roadmap-row')];
    const endpoints=new Set(edges.flatMap(edge=>[edge.blockingProjectId,edge.blockedProjectId]));
    const projectMarks=rows.flatMap(row=>{
      const id=row.dataset.roadmapProject;
      const mark=id&&endpoints.has(id)?row.querySelector('.roadmap-mark'):null;
      return id&&mark?[{id,mark,diamond:row.dataset.dateKind==='diamond'}]:[];
    });
    function measure() {
      if(!element?.offsetWidth)return;
      const origin=element.getBoundingClientRect();
      setMarks(new Map(projectMarks.map(({id,mark,diamond})=>{
        const {left,top,width,height}=mark.getBoundingClientRect();
        return [id,{left:left-origin.left,top:top-origin.top,width,height,diamond}];
      })));
    }
    // Label wrapping, opened dependency details and zoom can move a mark.
    const observer=new ResizeObserver(measure);
    observer.observe(element);
    rows.forEach(row=>observer.observe(row));
    measure();
    return ()=>observer.disconnect();
  },[canvas,edges]);

  return <svg className="roadmap-dependency-lines" width="100%" height="100%" role="group" aria-label="Project dependencies">
    <defs>{(['normal','conflict'] as const).map(state=><marker key={state} id={marker+state} markerWidth="5" markerHeight="5" refX="5" refY="2.5" orient="auto">
      <path className={'roadmap-arrow--'+state} d="M 0 0 L 5 2.5 L 0 5 Z"/>
    </marker>)}</defs>
    {edges.map(edge=>{
      const from=marks.get(edge.blockingProjectId),to=marks.get(edge.blockedProjectId);
      if(!from||!to)return null;
      const type=edge.kind==='direct'?'Direct project dependency':'Issue-derived project dependency';
      const description=`${type}: ${projects.get(edge.blockingProjectId)!.name} blocks ${projects.get(edge.blockedProjectId)!.name}`;
      return <path key={dependencyKey(edge)} role="img" aria-label={description} data-roadmap-dependency={edge.kind}
        className={'roadmap-dependency-line'+(edge.dateConflict?' roadmap-dependency-line--conflict':'')}
        d={connectorPath(from,to,edge.kind==='derived')} markerEnd={`url(#${marker+(edge.dateConflict?'conflict':'normal')})`}/>;
    })}
  </svg>;
}
