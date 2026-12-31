'use client'

import { useEffect, useState, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useNotes } from '@/hooks/useNotes'
import { NoteRow } from './NoteRow'
import { FolderGroup } from './FolderGroup'
import { Heart, Mic, MoreHorizontal, NotebookPen } from 'lucide-react'
import { EmptyState } from '@/components/mobile/ui'
import { generatePdf, slugify } from '@/lib/pdf'
import { Note } from '@/types'
import { FolderModal } from './FolderModal'
import { NoteOptionsMenu } from './NoteOptionsMenu'

export type FilterType = 'All' | 'Notes' | 'Favourite' | 'Folders' | 'Voice notes'

interface NotesListProps {
    userId: string | undefined;
    searchQuery: string;
    activeFilter: FilterType;
    viewMode?: 'list' | 'grid';
    onNotesCountParsed: (count: number) => void;
}

export const NotesList = ({ userId, searchQuery, activeFilter, viewMode = 'list', onNotesCountParsed }: NotesListProps) => {
    const router = useRouter()
    const { notes, loading, error, hasMore, fetchNotes, deleteNote, toggleFavourite, togglePin, updateNote } = useNotes(userId)
    const [page, setPage] = useState(1)
    const [folderModalNote, setFolderModalNote] = useState<Note | null>(null)
    const [cardMenuNote, setCardMenuNote] = useState<Note | null>(null)

    const existingFolders = useMemo(() => {
        const folders = new Set<string>();
        notes.forEach(n => {
            if (n.folder) folders.add(n.folder);
        });
        return Array.from(folders).sort();
    }, [notes]);

    // Trigger fetch when dependencies change
    useEffect(() => {
        if (userId) {
            let isFavourite = activeFilter === 'Favourite'
            // Determine note types to fetch
            let noteTypeFilter: string[] | undefined = undefined; // 'All' gets everything

            if (activeFilter === 'Notes') {
                // Notes should only show text notes (which are usually null or 'text')
                // Because we can't easily do OR (note_type is null OR note_type = 'text') natively with simple builder without .or(),
                // we assume text notes are null or we use .or() syntax.
                // It's cleaner to handle it in useNotes, but let's pass a specific flag or array.
                // Let's pass ['text'] and handle nulls in the hook if needed, or better, use .or('note_type.eq.text,note_type.is.null')
                noteTypeFilter = ['text'] // We will modify useNotes to handle this special case or just rely on 'text' if we backfill.
            } else if (activeFilter === 'Voice notes') {
                noteTypeFilter = ['voice']
            }

            fetchNotes(1, 30, undefined, isFavourite, false, activeFilter === 'Notes' ? [] : noteTypeFilter) // Passing empty array as special signal for 'Notes'
            setPage(1)
        }
    }, [userId, activeFilter, fetchNotes])

    // Cleanup blank notes on mount - only once when notes are loaded
    const [hasCleanedUp, setHasCleanedUp] = useState(false);
    useEffect(() => {
        if (userId && notes.length > 0 && !hasCleanedUp) {
            const blankNotes = notes.filter(n =>
                (!n.title || n.title.trim() === '' || n.title === 'Untitled document' || n.title === 'Untitled Note') &&
                (!n.content || n.content.replace(/<[^>]*>?/gm, '').trim() === '')
            );

            if (blankNotes.length > 0) {

                blankNotes.forEach(bn => deleteNote(bn.id));
            }
            setHasCleanedUp(true);
        }
    }, [userId, notes.length, notes, deleteNote, hasCleanedUp])

    // Inform parent of total notes for free plan limits
    // (In reality, free plan limit should check a dedicated server counter, 
    // but for UX we can use local array length as approximation if it's < 5, 
    // though if paginated, total count might be hidden. Assuming `count` isn't fully exposed, 
    // we'll pass `notes.length` for now or assume parent does its own check. We will pass notes.length)
    useEffect(() => {
        onNotesCountParsed(notes.length)
    }, [notes.length, onNotesCountParsed])

    const handleEdit = (note: Note) => {
        router.push(`/notes/edit?id=${note.id}`)
    }

    const [activeCardId, setActiveCardId] = useState<string | null>(null)

    const handleToggleFavourite = (note: Note) => {
        toggleFavourite(note.id, note.is_favourite)
    }

    const handleTogglePin = (note: Note) => {
        togglePin(note.id, note.is_pinned)
    }

    const handleAddToFolder = (note: Note) => {
        setFolderModalNote(note);
    }

    const handleSaveFolder = async (newFolder: string | null) => {
        if (folderModalNote) {
            await updateNote(folderModalNote.id, { folder: newFolder });
        }
    }

    const handleDownload = async (note: Note) => {
        try {
            await generatePdf(note.title, note.content || '');
        } catch (err) {
            console.error('Failed to download PDF:', err);
            alert('Unable to generate PDF at this time. Please try again.');
        }
    }

    const handleDelete = async (note: Note) => {
        // Immediate removal handled inside deleteNote with Undo Toast
        setPage(1);
        await deleteNote(note.id);
    }

    const loadMore = () => {
        if (!loading && hasMore) {
            setPage(p => p + 1)
            let isFavourite = activeFilter === 'Favourite'

            let noteTypeFilter: string[] | undefined = undefined;
            if (activeFilter === 'Notes') noteTypeFilter = []; // special signal for text/null
            else if (activeFilter === 'Voice notes') noteTypeFilter = ['voice'];

            fetchNotes(page + 1, 30, undefined, isFavourite, false, noteTypeFilter)
        }
    }

    // Filter notes by search query locally
    const filteredNotes = useMemo(() => {
        if (!searchQuery) return notes;
        const lowerQuery = searchQuery.toLowerCase();
        return notes.filter(n => {
            const textContent = n.content ? n.content.replace(/<[^>]*>?/gm, '') : '';
            return (n.title && n.title.toLowerCase().includes(lowerQuery)) ||
                (textContent.toLowerCase().includes(lowerQuery));
        });
    }, [notes, searchQuery])

    const sentinelRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!hasMore || loading) return;
        const el = sentinelRef.current;
        if (!el || typeof window === 'undefined' || !('IntersectionObserver' in window)) return;

        const observer = new IntersectionObserver((entries) => {
            if (entries[0]?.isIntersecting) {
                loadMore();
            }
        }, { rootMargin: '200px' });

        observer.observe(el);
        return () => observer.disconnect();
    }, [hasMore, loading, loadMore]);

    if (error) {
        return (
            <div className="flex flex-col items-center justify-center p-8 mt-4 text-center">
                <p className="m-body text-ink mb-4">{error}</p>
                <button
                    onClick={() => {
                        let noteTypeFilter: string[] | undefined = undefined;
                        if (activeFilter === 'Notes') noteTypeFilter = [];
                        else if (activeFilter === 'Voice notes') noteTypeFilter = ['voice'];
                        fetchNotes(1, 20, undefined, activeFilter === 'Favourite', false, noteTypeFilter)
                    }}
                    className="m-btn m-btn-secondary m-btn-sm m-press"
                >
                    Retry
                </button>
            </div>
        )
    }

    if (loading && page === 1) {
        return (
            <div className="flex flex-col gap-2 mt-5" aria-hidden>
                {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="m-skel h-[76px] w-full" />
                ))}
            </div>
        )
    }

    if (notes.length === 0 && !loading) {
        return (
            <EmptyState
                className="pt-12"
                icon={<NotebookPen size={28} strokeWidth={1.75} />}
                title="No notes yet"
                body="Tap New note to capture your first thought."
            />
        )
    }

    if (filteredNotes.length === 0 && searchQuery && !loading) {
        return (
            <div className="text-center py-8 m-body text-ink-2">
                No notes match your search.
            </div>
        )
    }

    // Render logic based on view mode
    const renderFolderCard = (note: Note) => {
        const isVoice = note.note_type === 'voice'
        const previewText = (isVoice ? note.transcript || note.content : note.content) || ''
        const preview = previewText.replace(/<[^>]*>?/gm, '').replace(/\s+/g, ' ').trim()
        const title = note.title?.trim() || 'Untitled'
        const selected = activeCardId === note.id
        const date = new Date(note.updated_at || note.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        const gradientIds = {
            light: `folder-light-${note.id}`,
            active: `folder-active-${note.id}`,
            dark: `folder-dark-${note.id}`,
            darkActive: `folder-dark-active-${note.id}`
        }
        return (
            <article key={note.id} className={`folder-card ${selected ? 'is-active' : ''} ${isVoice ? 'is-voice' : ''}`}>
                <div className="folder-card-hit" role="button" tabIndex={0} onClick={() => { setActiveCardId(note.id); window.setTimeout(() => handleEdit(note), 170) }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setActiveCardId(note.id); window.setTimeout(() => handleEdit(note), 170) } }} aria-label={`Open ${title}`}>
                    <span className="folder-card-back" />
                    <span className="folder-card-paper"><span>{preview || 'No preview available'}</span></span>
                    <span className="folder-card-pocket">
                        <svg className="folder-card-pocket-shape" viewBox="0 0 200 160" preserveAspectRatio="none" aria-hidden="true">
                            <defs><linearGradient id={gradientIds.light} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#F8FAFC"/><stop offset="1" stopColor="#F1F5F9"/></linearGradient><linearGradient id={gradientIds.active} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#60A5FA"/><stop offset="1" stopColor="#3B82F6"/></linearGradient><linearGradient id={gradientIds.dark} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#171C28"/><stop offset="1" stopColor="#121620"/></linearGradient><linearGradient id={gradientIds.darkActive} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3B82F6"/><stop offset="1" stopColor="#1D4ED8"/></linearGradient></defs>
                            <path className="folder-light-fill" style={{ fill: `url(#${gradientIds.light})` }} d="M0 20 C0 9 7 0 18 0 H91 C103 0 108 8 116 10 C128 14 141 10 154 10 H182 Q200 10 200 28 V142 Q200 160 182 160 H18 Q0 160 0 142 Z" />
                            <path className="folder-active-fill" style={{ fill: `url(#${gradientIds.active})` }} d="M0 20 C0 9 7 0 18 0 H91 C103 0 108 8 116 10 C128 14 141 10 154 10 H182 Q200 10 200 28 V142 Q200 160 182 160 H18 Q0 160 0 142 Z" />
                            <path className="folder-dark-fill" style={{ fill: `url(#${gradientIds.dark})` }} d="M0 20 C0 9 7 0 18 0 H91 C103 0 108 8 116 10 C128 14 141 10 154 10 H182 Q200 10 200 28 V142 Q200 160 182 160 H18 Q0 160 0 142 Z" />
                            <path className="folder-dark-active-fill" style={{ fill: `url(#${gradientIds.darkActive})` }} d="M0 20 C0 9 7 0 18 0 H91 C103 0 108 8 116 10 C128 14 141 10 154 10 H182 Q200 10 200 28 V142 Q200 160 182 160 H18 Q0 160 0 142 Z" />
                        </svg>
                        <span className="folder-card-top">
                            <span className="folder-card-badge">{isVoice ? <><Mic size={10} /> Voice</> : <><NotebookPen size={10} /> Note</>}</span>
                            <span className="folder-card-actions">
                                <button type="button"
                                    aria-label={note.is_favourite ? 'Remove favourite' : 'Add favourite'}
                                    className={`folder-card-action ${note.is_favourite ? 'is-favourite' : ''}`}
                                    onClick={(event) => { event.stopPropagation(); handleToggleFavourite(note) }}
                                ><Heart size={16} fill={note.is_favourite ? 'currentColor' : 'none'} /></button>
                                <button type="button"
                                    aria-label={`More options for ${title}`} className="folder-card-action"
                                    onClick={(event) => { event.stopPropagation(); setCardMenuNote(note) }}
                                ><MoreHorizontal size={17} /></button>
                            </span>
                        </span>
                        <span className="folder-card-title">{title}</span>
                        <span className="folder-card-date">{date}</span>
                    </span>
                </div>
            </article>
        )
    }

    return (
        <div className="mt-5">
            {activeFilter === 'Folders' ? (
                // Folders View
                <div>
                    {(() => {
                        const folderMap: Record<string, Note[]> = {}
                        const unfiled: Note[] = []

                        filteredNotes.forEach(note => {
                            if (note.folder) {
                                if (!folderMap[note.folder]) folderMap[note.folder] = []
                                folderMap[note.folder].push(note)
                            } else {
                                unfiled.push(note)
                            }
                        })

                        return (
                            <>
                                {Object.entries(folderMap).map(([folderName, folderNotes]) => (
                                    <FolderGroup
                                        key={folderName}
                                        folderName={folderName}
                                        notes={folderNotes}
                                        onEdit={handleEdit}
                                        onToggleFavourite={handleToggleFavourite}
                                        onTogglePin={handleTogglePin}
                                        onAddToFolder={handleAddToFolder}
                                        onDownload={handleDownload}
                                        onDelete={handleDelete}
                                    />
                                ))}
                                {unfiled.length > 0 && (
                                    <FolderGroup
                                        folderName="Unfiled"
                                        notes={unfiled}
                                        onEdit={handleEdit}
                                        onToggleFavourite={handleToggleFavourite}
                                        onTogglePin={handleTogglePin}
                                        onAddToFolder={handleAddToFolder}
                                        onDownload={handleDownload}
                                        onDelete={handleDelete}
                                    />
                                )}
                            </>
                        )
                    })()}
                </div>
            ) : viewMode === 'grid' ? (
                <div className="folder-card-grid">
                    {filteredNotes.map(renderFolderCard)}
                </div>
            ) : (
                // Standard View (All, Recents, Favourite)
                <div className="flex flex-col">
                    {filteredNotes.map(note => (
                        <NoteRow
                            key={note.id}
                            note={note}
                            onEdit={handleEdit}
                            onToggleFavourite={handleToggleFavourite}
                            onTogglePin={handleTogglePin}
                            onAddToFolder={handleAddToFolder}
                            onDownload={handleDownload}
                            onDelete={handleDelete}
                        />
                    ))}
                </div>
            )}

            {hasMore && (
                <>
                    <button
                        onClick={loadMore}
                        disabled={loading}
                        className="m-btn m-btn-ghost m-press w-full mt-2 disabled:opacity-50"
                    >
                        {loading ? 'Loading' : 'Load more'}
                    </button>
                    <div ref={sentinelRef} className="h-4 w-full" />
                </>
            )}

            <FolderModal
                isOpen={!!folderModalNote}
                onClose={() => setFolderModalNote(null)}
                currentFolder={folderModalNote?.folder || null}
                existingFolders={existingFolders}
                onSave={handleSaveFolder}
            />
            <NoteOptionsMenu
                note={cardMenuNote as Note}
                isOpen={!!cardMenuNote}
                onClose={() => setCardMenuNote(null)}
                onEdit={() => cardMenuNote && handleEdit(cardMenuNote)}
                onToggleFavourite={() => cardMenuNote && handleToggleFavourite(cardMenuNote)}
                onAddToFolder={() => { if (cardMenuNote) setFolderModalNote(cardMenuNote) }}
                onDownload={() => cardMenuNote && handleDownload(cardMenuNote)}
                onDelete={() => cardMenuNote && handleDelete(cardMenuNote)}
            />
        </div>
    )
}
