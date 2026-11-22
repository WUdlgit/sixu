'use client'

import { useEffect, useState } from 'react'
import { readIdeaBoard, type IdeaCard } from '@/db/idea-cards'
import emitter from '@/lib/emitter'

export function useIdeaBoard(owner: string) {
  const [cards,setCards] = useState<IdeaCard[] | null>(null)
  const [error,setError] = useState(false)
  const [revision,setRevision] = useState(0)
  useEffect(() => {
    let active = true
    const refresh = () => setRevision(value => value+1)
    emitter.on('sixu-chapters-changed',refresh)
    void readIdeaBoard(owner).then(rows => {
      if (active) { setCards(rows); setError(false) }
    }).catch(() => { if (active) setError(true) })
    return () => { active=false; emitter.off('sixu-chapters-changed',refresh) }
  },[owner,revision])
  return { cards,error,reload: () => setRevision(value => value+1) }
}
