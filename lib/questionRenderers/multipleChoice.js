import St from 'gi://St';
import Clutter from 'gi://Clutter';
import {createExplanationAndNext} from './shared.js';

export function renderMultipleChoiceQuestion(owner, current) {
    if (!owner?._quizAnswersBox) {
        return;
    }

    if (!owner._currentAnswerButtons) {
        owner._currentAnswerButtons = [];
    }

    const grid = owner._quizAnswersBox.layout_manager;
    current.answers.forEach((answer, index) => {
        const button = new St.Button({
            label: answer,
            style_class: 'lock-screen-quiz-answer',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });
        button.connect('clicked', () => {
            owner._setSelectedAnswer(index);
            return Clutter.EVENT_STOP;
        });
        const row = Math.floor(index / 2);
        const column = index % 2;
        grid.attach(button, column, row, 1, 1);
        owner._currentAnswerButtons.push(button);
    });

    const explanationRow = Math.ceil(current.answers.length / 2);
    createExplanationAndNext({
        owner,
        grid,
        explanationRow,
    });
}
