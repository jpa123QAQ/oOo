import { MessageSquare, UserCircle, Aperture, FolderClosed, FileText, RefreshCw, BarChart3, Users, Download, RotateCcw, MessageSquareMore, Sparkles, Footprints, HeartHandshake, Fingerprint } from 'lucide-react'
// Same Lucide components as the existing sidebar and each feature's own entry.
const icons={chat:MessageSquare,contacts:UserCircle,moments:Aperture,gallery:FolderClosed,official:FileText,'media-repair':RefreshCw,analytics:BarChart3,annual:FileText,dual:Users,relationship:HeartHandshake,export:Download,edits:RotateCcw,assistant:MessageSquareMore,'ai-clone':Fingerprint,inbox:Sparkles,footprint:Footprints}
export default function FunctionIcon({id,className,size=24}:{id:string;className?:string;size?:number}) {
  const Icon=icons[id as keyof typeof icons]||FolderClosed
  return <Icon size={size} className={className} aria-hidden="true"/>
}
