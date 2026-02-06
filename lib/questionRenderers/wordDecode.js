import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import {createExplanationAndNext} from './shared.js';

export function renderWordDecodeQuestion(owner, current) {
    const state = owner._quizState;
    if (!state) {
        return;
    }

    const letters = current.foreignLetters ?? Array.from(current.foreignWord);
    const shuffledLetters = current.shuffledLetters ?? owner._shuffle([...letters]);
    const letterSpacing = 5;

    state.wordDecode = {
        slots: [],
        tiles: [],
        pool: null,
    };

    const grid = owner._quizAnswersBox.layout_manager;
    const nativeLabel = new St.Label({
        text: current.nativeWord,
        style_class: 'lock-screen-quiz-native-word',
        x_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
    });
    owner._configureMultilineLabel(nativeLabel);
    grid.attach(nativeLabel, 0, 0, 2, 1);

    const slotsBox = new St.BoxLayout({
        style_class: 'lock-screen-quiz-letter-row',
        x_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
        reactive: true,
    });
    if (slotsBox.layout_manager?.set_spacing) {
        slotsBox.layout_manager.set_spacing(letterSpacing);
    }
    grid.attach(slotsBox, 0, 1, 2, 1);

    for (const letter of letters) {
        const slot = new St.Bin({
            style_class: 'lock-screen-quiz-letter-slot',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            reactive: true,
        });
        slot._expectedLetter = letter;
        slot._currentTile = null;
        slot._delegate = {
            acceptDrop: (source, actor) => {
                if (state.revealed) {
                    return false;
                }
                const tile = owner._getLetterTileFromDrag(source, actor);
                if (!tile) {
                    return false;
                }
                owner._logger?.debug('Letter dropped in slot', {
                    letter: tile._letterChar,
                    expected: slot._expectedLetter,
                });
                owner._placeLetterTileInSlot(tile, slot);
                return true;
            },
            handleDragOver: () => {
                if (state.revealed) {
                    return DND.DragMotionResult.NO_DROP;
                }
                return DND.DragMotionResult.MOVE_DROP;
            },
        };
        slotsBox.add_child(slot);
        state.wordDecode.slots.push(slot);
    }

    const tilesBox = new St.BoxLayout({
        style_class: 'lock-screen-quiz-letter-row',
        x_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
        reactive: true,
    });
    if (tilesBox.layout_manager?.set_spacing) {
        tilesBox.layout_manager.set_spacing(letterSpacing);
    }
    tilesBox._delegate = {
        acceptDrop: (source, actor) => {
            if (state.revealed) {
                return false;
            }
            const tile = owner._getLetterTileFromDrag(source, actor);
            if (!tile) {
                return false;
            }
            owner._logger?.debug('Letter dropped in pool', {letter: tile._letterChar});
            owner._returnLetterTileToPool(tile);
            return true;
        },
        handleDragOver: () => {
            if (state.revealed) {
                return DND.DragMotionResult.NO_DROP;
            }
            return DND.DragMotionResult.MOVE_DROP;
        },
    };
    grid.attach(tilesBox, 0, 2, 2, 1);
    state.wordDecode.pool = tilesBox;

    for (const letter of shuffledLetters) {
        const tile = new St.Button({
            label: letter,
            style_class: 'lock-screen-quiz-letter-tile',
            x_align: Clutter.ActorAlign.CENTER,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });
        tile._letterChar = letter;
        tile._currentSlot = null;
        const draggable = DND.makeDraggable(tile, {restoreOnSuccess: false});
        draggable.letterTile = tile;
        draggable.connect('drag-begin', () => {
            owner._draggingLetterTile = tile;
            owner._logger?.debug('Letter drag started', {letter: tile._letterChar});
        });
        draggable.connect('drag-end', () => {
            tile.opacity = 255;
            tile.visible = true;
            if (owner._draggingLetterTile === tile) {
                owner._draggingLetterTile = null;
            }
        });
        draggable.connect('drag-cancelled', () => {
            tile.opacity = 255;
            tile.visible = true;
            if (owner._draggingLetterTile === tile) {
                owner._draggingLetterTile = null;
            }
        });
        tile.connect('clicked', () => {
            if (state.revealed) {
                return Clutter.EVENT_STOP;
            }
            owner._handleLetterTileClick(tile);
            return Clutter.EVENT_STOP;
        });
        tilesBox.add_child(tile);
        state.wordDecode.tiles.push(tile);
    }

    createExplanationAndNext({
        owner,
        grid,
        explanationRow: 3,
    });

    owner._updateWordDecodeSubmitState();
}
