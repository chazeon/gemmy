# Browser suite: the old tests/test_browser.py, one row per old test

The old module (`tests/test_browser.py`, 85 tests under the `browser` marker that is gone) is deleted in the same change. Each old test ID is
listed with the new Playwright test that covers it (spec file, then test title). Parametrized IDs name the page in the
new title. Covered by a test that another port wrote: the spec names that group.

Old count: 85 (collected before the deletion).
Old tests that have no counterpart after this change: none. The layout, golden and SVG tests for `view-stishovite` and
`site-front` are new in this change (they were not in any port): see "Ported in this change" below.

| #   | Old test ID                                                                            | New test (spec, title)                                                                                                                 |
| --- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | test_the_plus_is_shown_only_while_no_start_tab_exists                                  | drops.spec.ts, "the plus is shown only while no start tab exists"                                                                      |
| 2   | test_a_hex_typed_in_the_color_field_is_the_color_and_the_hue_bar_moves_it              | panel.spec.ts, "site-panel: a hex typed in the color field is the color, and the hue bar moves it"                                     |
| 3   | test_page_layout[view-stishovite]                                                      | single-file.spec.ts, "view-stishovite: the layout holds at the desktop and phone widths" (new here)                                    |
| 4   | test_the_start_screen_covers_the_window_at_wide_and_phone[site-panel]                  | panel.spec.ts, "site-panel: the start screen covers the window at a wide window and a phone"                                           |
| 5   | test_customize_opens_the_style_sections_as_a_phone_sheet                               | panel.spec.ts, "site-panel: customize opens the style sections as a phone sheet"                                                       |
| 6   | test_an_informative_file_applies_its_saved_map_with_a_toast_that_offers_undo           | drops.spec.ts, "an informative file applies its saved map, with a toast that offers Undo"                                              |
| 7   | test_one_popup_at_a_time_the_file_menu_closes_the_export_menu                          | drops.spec.ts, "one popup at a time: the file menu closes the export menu"                                                             |
| 8   | test_page_steps_match_golden[view-closed]                                              | single-file.spec.ts, "view-closed: the steps match the golden"                                                                         |
| 9   | test_the_axis_triad_is_never_shown_on_the_start_screen[site-example]                   | panel.spec.ts, "site-example: the axis triad is never shown on the start screen"                                                       |
| 10  | test_exported_svg_has_only_colors_svg_tools_read[site-panel]                           | panel.spec.ts, "site-panel: the exported SVG has only colors SVG tools read"                                                           |
| 11  | test_a_style_edit_keeps_the_selected_object_by_its_identity                            | panel.spec.ts, "site-panel: a style edit keeps the selected object by its identity"                                                    |
| 12  | test_focus_goes_to_the_start_screen_on_new_tab_and_to_the_file_trigger_on_close        | drops.spec.ts, "focus goes to the start screen on New tab, and to the file trigger on a close"                                         |
| 13  | test_the_axis_triad_is_never_shown_on_the_start_screen[site-front]                     | drops.spec.ts, "the axis triad is never shown on the start screen (site-front)"                                                        |
| 14  | test_a_toast_expires_with_a_tab_switch                                                 | drops.spec.ts, "a toast expires with a tab switch"                                                                                     |
| 15  | test_a_config_error_starts_with_the_config_file_name                                   | drops.spec.ts, "a config error starts with the config file's name"                                                                     |
| 16  | test_page_layout[site-example]                                                         | panel.spec.ts, "site-example: the layout is right at a wide window and a phone"                                                        |
| 17  | test_a_bad_label_keeps_the_form_and_saves_nothing                                      | drops.spec.ts, "a bad label keeps the form and saves nothing"                                                                          |
| 18  | test_new_tab_opens_the_start_screen_once_and_is_transient                              | drops.spec.ts, "New tab opens the start screen once, and is transient"                                                                 |
| 19  | test_a_switch_while_a_structure_loads_shows_nothing_for_that_tab                       | drops.spec.ts, "a switch while a structure loads shows nothing for that tab"                                                           |
| 20  | test_with_the_open_flag_off_a_dropped_file_is_ignored                                  | single-file.spec.ts, "with the open-other-files flag off, a dropped file is ignored"                                                   |
| 21  | test_a_phone_tap_opens_the_selection_card                                              | panel.spec.ts, "site-panel: a phone tap opens the selection card, and the dock is not open with it"                                    |
| 22  | test_the_i_key_toggles_the_details_card_on_a_scene                                     | drops.spec.ts, "the i key toggles the details card on a scene"                                                                         |
| 23  | test_the_view_section_sets_the_atoms_check_and_the_outline_width                       | drops.spec.ts, "the View section sets the Atoms check and the outline width"                                                           |
| 24  | test_a_scene_among_the_sidecars_is_refused                                             | drops.spec.ts, "a scene among the sidecars is refused"                                                                                 |
| 25  | test_undo_by_pointer_opens_the_form_and_the_next_load_asks_again                       | drops.spec.ts, "Undo by a pointer click opens the form, and the next load asks again"                                                  |
| 26  | test_page_steps_match_golden[site-panel]                                               | panel.spec.ts, "site-panel: the steps match the golden"                                                                                |
| 27  | test_page_layout[site-panel]                                                           | panel.spec.ts, "site-panel: the layout is right at a wide window and a phone"                                                          |
| 28  | test_page_layout[view-drop]                                                            | single-file.spec.ts, "view-drop: the layout holds at the desktop and phone widths"                                                     |
| 29  | test_the_file_menu_lists_every_open_file_and_fits_the_window                           | drops.spec.ts, "the file menu lists every open file and fits the window"                                                               |
| 30  | test_a_second_note_replaces_the_first_and_its_action                                   | drops.spec.ts, "a second note replaces the first and its action"                                                                       |
| 31  | test_the_start_screen_covers_the_window_at_wide_and_phone[site-drop]                   | drops.spec.ts, "the start screen covers the window at wide and phone widths" (site-drop and site-front)                                |
| 32  | test_the_start_screen_covers_the_window_at_wide_and_phone[site-example]                | panel.spec.ts, "site-example: the start screen covers the window at a wide window and a phone"                                         |
| 33  | test_crossing_to_phone_keeps_the_sheet_opened_last_and_moves_focus_off_the_edge_tab    | drops.spec.ts, "crossing to phone keeps the sheet opened last and moves focus off the edge tab"                                        |
| 34  | test_a_bond_for_a_new_pair_is_saved_in_its_sorted_place_and_expanded                   | panel.spec.ts, "site-panel: a bond for a new pair is saved in its sorted place and expanded"                                           |
| 35  | test_the_dock_never_scrolls_sideways_with_a_reset_dot_showing                          | panel.spec.ts, "site-panel: the dock never scrolls sideways with a reset dot showing"                                                  |
| 36  | test_each_periodic_box_lines_up_with_the_window_box_below_it_in_light_and_dark         | panel.spec.ts, "site-panel: each periodic box lines up with the window box below it in light and in dark"                              |
| 37  | test_poscar_with_its_config_compiles_with_that_config                                  | drops.spec.ts, "a POSCAR with its config compiles with that config"                                                                    |
| 38  | test_page_steps_match_golden[site-example]                                             | panel.spec.ts, "site-example: the steps match the golden"                                                                              |
| 39  | test_page_steps_match_golden[site-drop]                                                | drops.spec.ts, "the page steps match their golden (steps.json, renderer.txt)"                                                          |
| 40  | test_a_gallery_card_opens_only_its_example_structure                                   | drops.spec.ts, "a gallery card opens only its example structure"                                                                       |
| 41  | test_exported_svg_has_only_colors_svg_tools_read[view-drop]                            | single-file.spec.ts, "view-drop: the export SVG has only colors SVG tools read"                                                        |
| 42  | test_three_files_give_a_menu_of_three_with_the_current_one_checked                     | drops.spec.ts, "three files give a menu of three, with the current one checked"                                                        |
| 43  | test_exported_svg_has_only_colors_svg_tools_read[view-closed]                          | single-file.spec.ts, "view-closed: the export SVG has only colors SVG tools read"                                                      |
| 44  | test_the_axis_triad_is_never_shown_on_the_start_screen[site-drop]                      | drops.spec.ts, "the axis triad is never shown on the start screen (site-drop)"                                                         |
| 45  | test_the_exported_json_holds_the_edited_values                                         | panel.spec.ts, "site-panel: the exported JSON holds the edited values"                                                                 |
| 46  | test_with_the_open_flag_off_the_export_menu_leads_with_copy_link_and_has_no_new_tab    | single-file.spec.ts, "with the open-other-files flag off, the export menu leads with copy link and has no new tab"                     |
| 47  | test_page_steps_match_golden[site-front]                                               | drops.spec.ts, "site-front: the steps match the golden (steps.json, renderer.txt)" (new here)                                          |
| 48  | test_a_bad_presets_import_says_why                                                     | drops.spec.ts, "a bad presets import says why"                                                                                         |
| 49  | test_page_layout[site-front]                                                           | drops.spec.ts, "site-front: the layout is within its tolerances (desktop and phone)" (new here)                                        |
| 50  | test_a_phone_sheet_has_a_close_button_and_escape_closes_it_to_the_customize_button     | panel.spec.ts, "site-panel: a phone sheet has a close button, and Escape closes it to the customize button"                            |
| 51  | test_the_prompt_counts_each_types_atoms_in_the_frame_read                              | drops.spec.ts, "the prompt counts each type's atoms in the frame read"                                                                 |
| 52  | test_page_layout[view-closed]                                                          | single-file.spec.ts, "view-closed: the layout holds at the desktop and phone widths"                                                   |
| 53  | test_the_single_file_page_says_it_cannot_compile_a_structure                           | single-file.spec.ts, "the single-file page says it cannot compile a structure"                                                         |
| 54  | test_the_file_island_has_no_dropdown_while_it_has_nothing_to_list                      | drops.spec.ts, "the file island has no dropdown while it has nothing to list"                                                          |
| 55  | test_the_file_island_spaces_its_right_end_evenly                                       | drops.spec.ts, "the file island spaces its right end evenly"                                                                           |
| 56  | test_exported_svg_has_only_colors_svg_tools_read[view-stishovite]                      | drops.spec.ts, "the exported SVG has only colors SVG tools read (SVG export of the view page)"                                         |
| 57  | test_outlines_off_disables_the_width_and_keeps_its_value                               | panel.spec.ts, "site-panel: outlines off disables the width and keeps its value"                                                       |
| 58  | test_a_file_with_only_type_ids_is_not_applied_by_its_saved_map                         | drops.spec.ts, "a file with only type ids is not applied by its saved map"                                                             |
| 59  | test_closing_the_current_file_moves_to_its_right_neighbor_and_the_focus_to_the_trigger | drops.spec.ts, "closing the current file moves to its right neighbor, and the focus to the trigger"                                    |
| 60  | test_a_color_pick_redraws_the_polyhedra_in_that_color                                  | panel.spec.ts, "site-panel: a color pick redraws the polyhedra in that color"                                                          |
| 61  | test_a_window_of_one_cell_draws_fewer_instances_than_the_wider_one                     | panel.spec.ts, "site-panel: a window of one cell draws fewer instances than the wider one"                                             |
| 62  | test_the_start_screen_covers_the_window_at_wide_and_phone[site-front]                  | drops.spec.ts, "the start screen covers the window at wide and phone widths" (site-drop and site-front)                                |
| 63  | test_the_style_button_opens_the_dock_at_its_sections                                   | panel.spec.ts, "site-panel: the style button opens the dock at its sections"                                                           |
| 64  | test_choosing_the_file_on_the_stage_changes_nothing                                    | drops.spec.ts, "choosing the file on the stage changes nothing"                                                                        |
| 65  | test_undo_by_keyboard_reaches_the_button_with_tab_and_presses_enter                    | drops.spec.ts, "Undo by the keyboard reaches the button with Tab and presses it with Enter"                                            |
| 66  | test_exported_svg_has_only_colors_svg_tools_read[site-drop]                            | drops.spec.ts, "the site-drop run's exported SVG has only colors SVG tools read" (new here; holds over no steps, as the old check did) |
| 67  | test_page_steps_match_golden[view-drop]                                                | single-file.spec.ts, "view-drop: the steps match the golden"                                                                           |
| 68  | test_exported_svg_has_only_colors_svg_tools_read[site-front]                           | drops.spec.ts, "the exported SVG of the hosted site's card has only colors SVG tools read"                                             |
| 69  | test_a_file_keeps_its_view_and_selection_when_the_page_switches_away_and_back          | drops.spec.ts, "a file keeps its view and selection when the page switches away and back"                                              |
| 70  | test_a_lammps_file_without_types_asks_for_them_and_then_shows                          | drops.spec.ts, "a LAMMPS file without types asks for them, and then shows"                                                             |
| 71  | test_an_edited_atom_radius_shows_its_reset_dot_and_the_dot_restores_the_default        | panel.spec.ts, "site-panel: an edited atom radius shows its reset dot, and the dot restores the default"                               |
| 72  | test_the_axis_triad_is_never_shown_on_the_start_screen[site-panel]                     | panel.spec.ts, "site-panel: the axis triad is never shown on the start screen"                                                         |
| 73  | test_the_dropdown_has_no_start_screen_item_and_the_export_menu_has_no_new_tab          | drops.spec.ts, "the dropdown has no start screen item, and the export menu has no New tab"                                             |
| 74  | test_with_the_open_flag_off_one_file_is_its_name_as_text                               | single-file.spec.ts, "with the open-other-files flag off, one file is its name as text"                                                |
| 75  | test_the_exported_toml_holds_the_edited_values                                         | panel.spec.ts, "site-panel: the exported TOML holds the edited values"                                                                 |
| 76  | test_a_toast_shows_once_per_load                                                       | drops.spec.ts, "a toast shows once per load"                                                                                           |
| 77  | test_the_example_page_opens_its_structure_with_the_style_sections                      | panel.spec.ts, "site-example: opens its structure with the style sections and the color-scheme dropdown"                               |
| 78  | test_page_layout[site-drop]                                                            | drops.spec.ts, "the page layout is within its tolerances (desktop and phone)"                                                          |
| 79  | test_a_saved_map_is_used_by_its_button_and_applied_with_apply                          | drops.spec.ts, "a saved map is used by its button and applied with Apply"                                                              |
| 80  | test_a_dropped_structure_draws_what_the_example_draws                                  | drops.spec.ts, "a dropped structure draws what the example draws"                                                                      |
| 81  | test_page_steps_match_golden[view-stishovite]                                          | single-file.spec.ts, "view-stishovite: the steps match the golden" (new here)                                                          |
| 82  | test_no_toolbar_chevron_is_drawn_on_the_start_screen                                   | drops.spec.ts, "no toolbar chevron is drawn on the start screen"                                                                       |
| 83  | test_exported_svg_has_only_colors_svg_tools_read[site-example]                         | panel.spec.ts, "site-example: the exported SVG has only colors SVG tools read"                                                         |
| 84  | test_a_bond_window_is_typed_from_the_keyboard                                          | panel.spec.ts, "site-panel: a bond window is typed from the keyboard and read back as typed"                                           |
| 85  | test_a_file_is_closed_from_the_keyboard_and_the_focus_stays_on_the_trigger             | drops.spec.ts, "a file is closed from the keyboard, and the focus stays on the trigger"                                                |

## Ported in this change

- `view-stishovite` golden and layout (rows 3 and 81 had no counterpart): `support/view-scenario.ts` is the view scenario
  ported step for step; single-file.spec.ts runs it on the view page.
- `site-front` golden and layout (rows 47 and 49): drops.spec.ts runs the front page's start screen, the card, then the same
  view scenario.
- `site-drop` SVG (row 66): the old check read the SVG of each recorded step; the drops run exports none, so the check holds
  over no steps, as before.
- The golden comparison again compares the exported SVG's canonical text with `export-svg.svg` when the renderer matches
  (rows 56 and 68 depend on it); `expectGolden` in support/golden.ts ports `canonical_svg` to run in the page.
- Step 3: `window.__gemmyShare.pending()` (web/src/app/shell/test-hooks.ts, from `addressWriteDue` in app/stage/share.ts) lets the phone
  drag test in panel.spec.ts wait for the address write to be done, then read the hash (no time-based wait).

## Waits that remain

- No fixed sleep is used in web/e2e, except the one `waitForTimeout` of cell.spec.ts (the 6 s clock of the clipboard warning,
  listed under "cell.spec.ts" below).
- The view scenario's phone step waits up to 2 s for the customize button to take focus
  (`page.waitForFunction`, support/view-scenario.ts). It is a bound on a state, not a sleep: the step records whatever the
  page does, and the golden compares it.
- `settle` (support/gl-counters.ts) polls the draw counters every 200 ms until they hold still, a state wait with a 15 s limit.
- `test.setTimeout(300_000)` on the panel's golden runs (a whole page's run takes minutes on a slow machine); a limit, not a wait.

## cell.spec.ts

Old count: 24 (collected before the deletion). New: cell.spec.ts, 24 tests,
one per old ID (the seven row labels are seven tests). Every old assertion is an `expect` with the same value, tolerance
(pytest.approx rel 1e-3 and 0.01 abs for the water pair, 0.5 px for the flush edges, 8 px for the gap) and golden text.

| #   | Old test ID                                                                     | New test (cell.spec.ts, title)                                                         |
| --- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1   | test_the_panel_runs_view_cell_atoms_bonds_shapes                                | the panel runs View, Cell, Atoms, Bonds, Shapes                                        |
| 2   | test_the_cell_section_is_periodic_the_box_keep_whole_and_reset                  | the Cell section is Periodic, From, To, Reset box and Whole molecules, in that order   |
| 3   | test_the_unit_cell_is_on_and_the_display_box_off_by_default                     | the unit cell is on and the display box off by default, and the scene holds the window |
| 4   | test_the_display_box_is_drawn_when_it_is_on_and_is_longer_than_the_unit_cell    | the display box is drawn when it is on, and is twice as long as the unit cell along a  |
| 5   | test_when_the_display_box_is_the_unit_cell_it_is_still_drawn_as_a_solid_outline | with the display box the unit cell, it is still drawn as a solid outline               |
| 6   | test_whole_molecules_box_ends_flush_with_the_periodic_rows_a_box                | the Whole molecules box ends flush with the Periodic rows' first box                   |
| 7   | test_a_made_up_box_starts_with_the_unit_cell_off_and_says_so                    | a made-up box starts with the unit cell off, and says so in the Cell section           |
| 8   | test_the_details_card_says_the_box_is_made_up_while_the_structure_is_open       | the details card says the box is made up while the structure is open                   |
| 9   | test_a_unit_cell_the_user_hid_stays_hidden_for_the_next_crystal                 | a unit cell the user hid stays hidden for the next crystal                             |
| 10  | test_a_unit_cell_the_user_turned_on_stays_on_when_a_no_cell_tab_is_revisited    | a unit cell the user turned on stays on when a no-cell tab is revisited                |
| 11  | test_the_clipboard_warning_of_copy_link_stays_past_five_seconds                 | the clipboard warning of Copy link stays past five seconds                             |
| 12  | test_keep_molecules_whole_shows_a_water_across_a_face_whole                     | keep molecules whole: a water across a face opens whole, and splits with the row off   |
| 13  | test_the_motion_section_follows_shapes_on_a_trajectory                          | the Motion section follows Shapes on a trajectory                                      |
| 14  | test_the_condensed_row_labels_are_one_line_and_not_cut_off[Color scheme]        | the row label Color scheme is one line and not cut off                                 |
| 15  | test_the_condensed_row_labels_are_one_line_and_not_cut_off[Metal pairs]         | the row label Metal pairs is one line and not cut off                                  |
| 16  | test_the_condensed_row_labels_are_one_line_and_not_cut_off[Hysteresis (%)]      | the row label Hysteresis (%) is one line and not cut off                               |
| 17  | test_the_condensed_row_labels_are_one_line_and_not_cut_off[Periodic]            | the row label Periodic is one line and not cut off                                     |
| 18  | test_the_condensed_row_labels_are_one_line_and_not_cut_off[From]                | the row label From is one line and not cut off                                         |
| 19  | test_the_condensed_row_labels_are_one_line_and_not_cut_off[To]                  | the row label To is one line and not cut off                                           |
| 20  | test_the_condensed_row_labels_are_one_line_and_not_cut_off[Whole molecules]     | the row label Whole molecules is one line and not cut off                              |
| 21  | test_the_folder_header_summaries_are_condensed_too                              | the folder header summaries are in the condensed face too                              |
| 22  | test_a_reset_dot_starts_hidden_at_its_default_and_shows_off_it                  | a reset dot starts hidden at its default, and shows once the value is off it           |
| 23  | test_the_page_raised_no_errors                                                  | the page raises no errors through a crystal, a water, a no-cell PDB and a trajectory   |
| 24  | test_more_follows_the_detail_as_the_message_line_changes_width                  | More follows the detail as the message line changes width                              |

Not ported, by design: the phone pass of the old driver (it ran the same five parts at 390 by 844 only to save screenshots
under GEMMY_CELL_SHOTS; it asserted nothing, and only its page errors reached the old error test, which now runs on the
desktop). The screenshots are not kept: a failing test keeps its trace and screenshot in the report.

Waits kept in cell.spec.ts, and why:

- `page.waitForTimeout(6000)` in the clipboard test (row 11): the test's own clock. The warning must still show six seconds
  after it appeared, so the time passing is what is checked.
- `untilStill` (message line width, row 24): a state wait, a `waitForFunction` polling the box every 100 ms until it holds still.
- Every other wait is an `expect.poll` or a `toHaveCount`/`toHaveAttribute` on the state the next step reads.

## show.spec.ts

Old count: 12 (collected before the deletion). New: show.spec.ts, 13
tests: the old objects-summary test (row 2) is split in two, one per part it checked, and the old fit test is two tests
(light and dark).

| #   | Old test ID                                                              | New test (show.spec.ts, title)                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | test_the_folders_start_collapsed_with_their_summaries                    | the folders start collapsed, with their summaries and rows                                                                                                                                           |
| 2   | test_the_objects_summary_follows_its_ticks_shut_or_open                  | the Visible objects summary follows its ticks, and reads the ticks when open (first part); the Visible objects summary reads None with all three off, and follows the ticks while shut (second part) |
| 3   | test_the_boxes_summary_follows_its_ticks                                 | the Visible boxes summary follows its ticks                                                                                                                                                          |
| 4   | test_every_summary_fits_the_collapsed_header_at_1280_by_800[light]       | every summary fits its collapsed header at 1280 by 800, in the light theme                                                                                                                           |
| 5   | test_every_summary_fits_the_collapsed_header_at_1280_by_800[dark]        | every summary fits its collapsed header at 1280 by 800, in the dark theme                                                                                                                            |
| 6   | test_bonds_off_hides_the_bonds_on_the_stage_and_in_the_svg               | Bonds off hides the bonds on the stage and in the SVG export                                                                                                                                         |
| 7   | test_ticking_bonds_back_restores_the_bonds_exactly                       | ticking Bonds back restores the bonds exactly                                                                                                                                                        |
| 8   | test_bonds_off_keeps_the_displacement_arrows_on_the_stage_and_in_the_svg | Bonds off keeps the displacement arrows on the stage and in the SVG export                                                                                                                           |
| 9   | test_a_click_on_a_polyhedron_picks_it_only_while_the_shapes_are_shown    | a click on a polyhedron picks it only while the shapes are shown                                                                                                                                     |
| 10  | test_shapes_off_hides_the_polyhedra_on_the_stage_and_in_the_svg          | Shapes off hides the polyhedra on the stage and in the SVG export                                                                                                                                    |
| 11  | test_ticking_shapes_back_restores_them_exactly                           | ticking Shapes back restores them exactly                                                                                                                                                            |
| 12  | test_the_page_raised_no_errors                                           | the page raises no errors through the stishovite, the c60 bonds and the rocksalt structures                                                                                                          |

Downloads: every SVG export is taken with `page.waitForEvent("download")` and saved under `testInfo.outputPath()`. The old
driver read the blob the page made (`URL.createObjectURL` hook); the download is the file the user gets, so it is the
stronger check. The screenshots (GEMMY_SHOW_SHOTS) are not kept, as in cell.

Waits kept in show.spec.ts, and why:

- `afterPress` (row 9): after each press on the stage, two animation frames (`requestAnimationFrame` twice). It replaces the
  old 200 ms sleep: the page draws the press's result in a frame, so the wait is on the frame, not the clock.
- Every other wait is an `expect.poll` on the stage's reading, the folder's header or the compile.

Files the tests use: the stishovite POSCAR and config and the c60 POSCAR come from the run's drop folder (`dropPath`, run-state.ts);
the c60 config without its cage is written under the worker's output folder in `beforeAll`, and rocksalt is read from
tests/fixtures/rocksalt. Each worker builds its hosted site under `testInfo.outputPath()` and stops its server in `afterAll`.

## Binary trajectories (binary.spec.ts, deleted)

Old count: 9 (collected before the deletion). New: binary.spec.ts,
9 tests, one per old test. The old driver ran all nine steps on one page; each test here opens a fresh page at the
desktop size (1280 x 800; the old window had no size of its own). The fixtures are read from web/test/fixtures/binary and
sent to the page as bytes; the run serves nothing extra.

| #   | Old test ID                                                                     | New test (spec, title)                                                                                                                          |
| --- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | test_a_dcd_dropped_alone_says_it_needs_its_topology                             | binary.spec.ts, "a DCD dropped alone says it needs its topology"                                                                                |
| 2   | test_an_xtc_with_its_topology_plays_its_five_frames                             | binary.spec.ts, "an XTC with its topology plays its five frames"                                                                                |
| 3   | test_a_held_binary_read_spans_the_whole_run_before_any_frame_loads              | binary.spec.ts, "a held binary read spans the whole run before any frame loads"                                                                 |
| 4   | test_a_cut_dcd_plays_its_complete_frames_and_says_so                            | binary.spec.ts, "a cut DCD plays its complete frames and says so"                                                                               |
| 5   | test_a_gro_or_pdb_of_three_frames_plays_as_a_trajectory_on_its_own              | binary.spec.ts, "a GRO or PDB of three frames plays as a trajectory on its own" (the GRO, then the PDB)                                         |
| 6   | test_a_gro_whose_atom_count_changes_names_the_frame                             | binary.spec.ts, "a GRO whose atom count changes names the frame"                                                                                |
| 7   | test_an_xtc_with_a_gzipped_pdb_topology_plays_its_five_frames                   | binary.spec.ts, "an XTC with a gzipped PDB topology plays its five frames"                                                                      |
| 8   | test_an_xtc_with_a_plain_gro_topology_over_the_size_limit_plays_its_five_frames | binary.spec.ts, "an XTC with a plain GRO topology over the size limit plays its five frames" (201 MB GRO built in the page; test timeout 180 s) |
| 9   | test_an_xtc_with_a_byte_order_mark_pdb_topology_plays_its_five_frames           | binary.spec.ts, "an XTC with a PDB topology that starts with a byte order mark plays its five frames"                                           |

Waits kept in binary.spec.ts: none on time. Each wait is an `expect.poll` on the player's state (the playback hook) or on
the page text, with a 30 s limit. The held read (row 3) is held by the page's own hook (`setReadHold("first")`, then
`releaseRead()`), a state, not a delay. The old driver's 100 ms polling loop is gone.

## PDB and GRO on their own (pdb.spec.ts, deleted)

Old count: 5 (collected before the deletion). New: pdb.spec.ts, 5
tests, one per old test, each on a fresh page at 1280 x 800. The old WebGL 2 retry loop is gone: a launch without WebGL 2
fails the global setup (global-setup.ts logs the renderer), so the tests need no skip. The old pageErrors check is kept in
row 3 (the mystery GRO). The old module's `GEMMY_PDB_SHOTS` screenshots are a review aid, not a test: they are the
last test in pdb.spec.ts, skipped unless that variable names a folder. Its phone view is a viewport only (Playwright
here sets no touch emulation, so the Android user agent of the old mobile emulation is not sent).

| #   | Old test ID                                                          | New test (spec, title)                                                                           |
| --- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1   | test_a_pdb_dropped_alone_opens_with_elements_from_its_atom_names     | pdb.spec.ts, "a PDB dropped alone opens with elements from its atom names"                       |
| 2   | test_a_gro_dropped_alone_opens                                       | pdb.spec.ts, "a GRO dropped alone opens"                                                         |
| 3   | test_a_gro_with_no_name_is_guessed_and_the_card_lists_pdb_and_gro    | pdb.spec.ts, "a GRO with no name is guessed, and the card lists PDB and GRO" (page errors: none) |
| 4   | test_a_pdb_with_no_cell_opens_in_a_made_up_box_with_the_note         | pdb.spec.ts, "a PDB with no cell opens in a made-up box, with the note"                          |
| 5   | test_an_xyz_water_with_no_lattice_opens_in_a_made_up_box_and_says_so | pdb.spec.ts, "an XYZ water with no lattice opens in a made-up box and says so"                   |

Not a test (the old GEMMY_PDB_SHOTS option): pdb.spec.ts, "review screenshots of the chooser and the no-cell notes".

Waits kept in pdb.spec.ts: none on time. `expect.poll` and `toHaveTitle` wait on the page's state. The screenshot
test waits for two animation frames before each shot (a frame, not a delay), and for the drawn frame counter to rise.

## followview.spec.ts (4 old tests)

Old count: 4 (collected before the deletion). New: followview.spec.ts, 4 tests.
Each test opens a fresh hosted page (site-drop), drops its own trajectory and picks its own atom; the old run's shared state
is not carried between tests. The trajectory is made by scripts/make_trajectory.py (30 atoms, 20 frames) under the test's
output folder and dropped as text. The export is a real download, saved under testInfo.outputPath().

| #   | Old test ID                                                 | New test (spec, title)                                                       |
| --- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | test_the_highlight_moves_with_its_atom                      | followview.spec.ts, "the highlight moves with its atom"                      |
| 2   | test_the_details_card_shows_the_shown_frames_coordinates    | followview.spec.ts, "the details card shows the shown frame's coordinates"   |
| 3   | test_center_brings_the_moved_atom_to_the_middle             | followview.spec.ts, "Center brings the moved atom to the middle"             |
| 4   | test_an_svg_export_at_the_last_frame_differs_from_frame_one | followview.spec.ts, "an SVG export at the last frame differs from frame one" |

Waits kept: `settle` (support/gl-counters.ts) after each pick click, each seek and each export: a state wait (the counters
hold still), the same as the other ports. The old fixed frame waits became `expect.poll` on the player's state.

## keep-centered.spec.ts (2 old tests)

Old count: 2. New: keep-centered.spec.ts, 2 tests. Each test opens a fresh hosted page (site-drop), drops its own files
(the drifting molecule, and with the config that turns the option off) and walks the eight frames.

| #   | Old test ID                                                           | New test (spec, title)                                                                     |
| --- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1   | test_a_molecule_is_kept_centered_by_default_so_no_atom_leaves_the_box | keep-centered.spec.ts, "a molecule is kept centered by default, so no atom leaves the box" |
| 2   | test_with_keep_centered_off_the_molecule_crosses_the_face             | keep-centered.spec.ts, "with keep centered off, the molecule crosses the face"             |

Changed: the last frame's screenshot (old: GEMMY_KEEP_CENTERED_SHOTS folder) is attached to the test report on every run.
Both tests also assert that the page threw no error (the old check ran once, over both walks).

Waits kept: `settle` after each frame's seek (state wait, as above).

## trace.spec.ts (5 old tests)

Old count: 5 (the parametrized item is two IDs). New: trace.spec.ts, 5 tests. Each test opens a fresh hosted page (site-drop),
drops the walk with its config and steps the player with the period key where the old run stepped it.

| #   | Old test ID                                                           | New test (spec, title)                                                             |
| --- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | test_the_player_is_on_frame_one_and_the_bond_has_dashes_on_the_canvas | trace.spec.ts, "the player is on frame one, and the bond has dashes on the canvas" |
| 2   | test_the_svg_export_has_the_canvas_dashes_on_a_shown_frame[0]         | trace.spec.ts, "the SVG export has the canvas dashes on frame one"                 |
| 3   | test_the_svg_export_has_the_canvas_dashes_on_a_shown_frame[1]         | trace.spec.ts, "the SVG export has the canvas dashes on frame two"                 |
| 4   | test_the_stretched_frame_has_the_dashes_the_rest_frame_has            | trace.spec.ts, "the stretched frame has the dashes the rest frame has"             |
| 5   | test_a_hidden_bond_has_no_dashes_on_the_canvas_or_in_the_svg          | trace.spec.ts, "a hidden bond has no dashes on the canvas or in the SVG"           |

Waits kept: the period key's step waits for the readout to say the frame (`expect.poll`), then `settle`.

## capture.spec.ts (6 old tests)

Old count: 6. New: capture.spec.ts, 6 tests, each on a fresh capture page (480 x 320). The stishovite page is the run's
view-closed page with `?capture=1`. The whole-cell page (no [cells] box) is built by `uv run gemmy` under the file's output
folder in beforeAll and served from a local server that afterAll stops.

| #   | Old test ID                                                                         | New test (spec, title)                                                                            |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | test_capture_page_has_no_ui                                                         | capture.spec.ts, "the capture page has no UI, only its canvas"                                    |
| 2   | test_set_changes_the_state                                                          | capture.spec.ts, "set changes the state"                                                          |
| 3   | test_the_axes_toggle_puts_the_triad_in_the_svg_or_leaves_it_out                     | capture.spec.ts, "the Axes toggle puts the triad in the SVG or leaves it out"                     |
| 4   | test_the_display_box_toggle_draws_one_solid_lighter_path_in_the_svg                 | capture.spec.ts, "the Display box toggle draws one solid lighter path in the SVG"                 |
| 5   | test_a_display_box_equal_to_the_unit_cell_is_drawn_in_the_svg_when_the_toggle_is_on | capture.spec.ts, "a Display box equal to the unit cell is drawn in the SVG when the toggle is on" |
| 6   | test_png_export_has_the_stage_size                                                  | capture.spec.ts, "the PNG export has the stage size, at twice the stage"                          |

Waits kept: `waitForFunction` for `window.gemmy` (a state wait, bounded by 60 s); no sleeps.

## labels.spec.ts (9 old IDs, Playwright P4a)

The old module are deleted in the same change. Old count: 9
(collected before the deletion). Spec: labels.spec.ts, under
the describe "labels and their elements". Each test opens a fresh page on the nacl site; the files the nacl drop folder
does not hold (many.pdb, unknown.pdb, unknown2.pdb) are dropped as text from the spec.

| #   | Old test ID                                                                                 | New test (spec, title)                                                                                    |
| --- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1   | test_a_small_pdb_has_one_folder_per_label_and_no_filter_box                                 | labels.spec.ts, "a small PDB has one folder per label and no filter box"                                  |
| 2   | test_the_elements_tab_styles_every_label_of_an_element_and_a_label_can_override_one_field   | labels.spec.ts, "the Elements tab styles every label of an element, and a label can override one field"   |
| 3   | test_changing_the_element_of_a_label_recolors_it_and_writes_labels_elements                 | labels.spec.ts, "changing the element of a label recolors it and writes labels.elements"                  |
| 4   | test_a_file_of_many_labels_has_a_filter_box_that_cuts_the_folders                           | labels.spec.ts, "a file of many labels has a filter box that cuts the folders"                            |
| 5   | test_the_card_lists_only_the_labels_with_no_element_and_a_pick_is_written_to_the_config     | labels.spec.ts, "the card lists only the labels with no element, and a pick is written to the config"     |
| 6   | test_open_with_no_pick_draws_the_label_as_unknown                                           | labels.spec.ts, "Open with no pick draws the label as unknown"                                            |
| 7   | test_bonds_have_element_and_label_rules_and_a_label_rule_makes_the_element_rule_mixed       | labels.spec.ts, "bonds have element and label rules, and a label rule makes the element rule mixed"       |
| 8   | test_a_second_rule_for_a_pair_is_the_folder_shown_last_of_its_pair_and_titled_by_its_window | labels.spec.ts, "a second rule for a pair is the folder shown last of its pair, and titled by its window" |
| 9   | test_a_tab_switch_keeps_the_clicked_tab_bar_where_it_is_on_screen                           | labels.spec.ts, "a tab switch keeps the clicked tab bar where it is on screen"                            |

Coverage notes:

- Every old assertion is an `expect` with the old value or tolerance (the 300 ms sleep after a tab choice and the
  `window.__pageErrors` check are gone: the next step waits on its own state, and the page-error check is the fixture's,
  after every test).
- Test 2 holds three dependent steps in one test (H's radius, then HW1's color, then "mixed" on H). Tests 7 and 8 reach
  the same bond state through one helper (`waterBonds`); test 8 then adds the second rule.
- Not ported: the old driver's phone pass (390 x 844, bonds and the card on a phone) and the screenshots. They ran only
  when `GEMMY_LABEL_SHOTS` named a folder and asserted nothing in the pytest run. These specs do not cover the phone
  pass of the labels; it is a gap to fill with a phone test if the labels need one.

Waits kept (state waits, no time waits):

- `untilStill` (labels.spec.ts): polls an element's box until two polls give the same box, for the dock's slide, a
  fold and a scroll. This is the state of the element, not a clock.
- No `waitForTimeout`: the old driver had none for the test's own clock; its one 300 ms settle after a tab choice is removed.

## format.spec.ts (4 old IDs, Playwright P4a)

The old module are deleted in the same change. Old count: 4
(collected before the deletion). Spec: format.spec.ts. The
hosted site with the gallery card for frames.txt is built per test under `testInfo.outputPath()` and served by a server
the test owns (the nacl site has no such card).

| #   | Old test ID                                                        | New test (spec, title)                                                           |
| --- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| 1   | test_a_lammps_dump_with_no_name_is_preselected_and_plays           | format.spec.ts, "a LAMMPS dump with no name is preselected and plays"            |
| 2   | test_a_poscar_with_no_name_has_no_guess_and_opens_as_vasp          | format.spec.ts, "a POSCAR with no name has no guess and opens as VASP"           |
| 3   | test_a_wrong_format_shows_its_error_on_the_card_and_the_card_stays | format.spec.ts, "a wrong format shows its error on the card, and the card stays" |
| 4   | test_a_gallery_tab_takes_the_format_choice_and_opens               | format.spec.ts, "a gallery tab takes the format choice and opens"                |

Coverage notes:

- The dump is a deterministic four-atom walk written in TypeScript (the old one came from Python's random module). The
  test counts its frames (10, loaded, readout "1 / 10"); it never checked the values.
- The card's screenshot, which the old driver saved only when `GEMMY_FORMAT_SHOTS` named a folder, is attached to the
  test report.
- Each test drops its own files and runs its own choice; the old single run's order is kept inside each test.

Waits kept: none. The format tests use only `expect.poll` on the card, the Select and the title.

## Moving quality: the scrub (moving-quality.spec.ts, deleted)

Old count: 5 (collected before the deletion). New: moving-quality.spec.ts, the describe "the scrub: ...", 5 tests. Each test
opens a fresh page on the hosted site-drop page and drops a small trajectory (2,560 atoms, support/srtio3.ts, served by a
route) and its config. Where the old test played 1.2 s to teach the stage that the structure is slow, the new test calls
the test hook `window.__gemmyQuality.markSlow()` (app/shell/test-hooks.ts, which calls `MovingQuality.markKnownSlow()` on the
shown structure's record) after the bake. The real input is unchanged: the thumb is dragged, the play button is pressed.
The learning from real frames is covered once, by the large-structure test below.

| #   | Old test ID                                                   | New test (spec, title)                                                                                           | Tag  |
| --- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | test_the_trajectory_is_baked_before_the_scrub                 | moving-quality.spec.ts, "the trajectory is baked before the scrub"                                               | none |
| 2   | test_a_press_on_the_thumb_draws_in_a_moving_quality           | moving-quality.spec.ts, "a press on the thumb draws in a moving quality"                                         | none |
| 3   | test_the_drag_moves_the_head_across_the_bar                   | moving-quality.spec.ts, "the drag moves the head across the bar" (the head ends at the bar's end; no drag limit) | none |
| 4   | test_the_release_returns_data_quality_to_full_within_a_second | moving-quality.spec.ts, "the release returns data-quality to full" (polled for full; no deadline)                | none |
| 5   | test_playing_keeps_data_quality_full                          | moving-quality.spec.ts, "playing keeps data-quality full" (after a scrub and its release, as the old run)        | none |

## Moving quality: the camera (moving-quality.spec.ts, deleted)

Old count: 5. New: moving-quality.spec.ts, the describe "the camera: ...", 5 tests, each on a fresh page with a small
structure marked slow by the hook, as above.

| #   | Old test ID                                                        | New test (spec, title)                                                           | Tag  |
| --- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ---- |
| 1   | test_a_held_fly_key_draws_in_a_moving_quality                      | moving-quality.spec.ts, "a held fly key draws in a moving quality"               | none |
| 2   | test_the_fly_release_returns_data_quality_to_full_within_a_second  | moving-quality.spec.ts, "the fly release returns data-quality to full" (polled)  | none |
| 3   | test_a_trackball_drag_draws_in_a_moving_quality                    | moving-quality.spec.ts, "a trackball drag draws in a moving quality"             | none |
| 4   | test_the_drag_release_returns_data_quality_to_full_within_a_second | moving-quality.spec.ts, "the drag release returns data-quality to full" (polled) | none |
| 5   | test_a_glide_keeps_data_quality_full                               | moving-quality.spec.ts, "a glide keeps data-quality full"                        | none |

## Moving quality: a large structure learns it is slow (moving-quality.spec.ts, new)

Not in the old suite as a separate test: the old scrub test on the 53,240-atom trajectory is kept as the one browser check of
the real learning. The describe "a large structure learns it is slow from its full frames" drops the large trajectory (22
cells, 20 frames, about 30 MB), plays it for 1.2 s, and then scrubs: "a press on the thumb draws in a moving quality after
real frames", tagged `@timing` (the timing project, one worker). Its pass condition is state only (the levels read while the
thumb is held), but whether the stage learns depends on how fast this machine draws full frames.

Coverage notes:

- The old assertions are kept as state checks: the press and move counts, the head across the bar (near the last frame),
  the stage full again after each release, and the exact `["full"]` levels while playing and gliding. The moving set is the
  old one (`moving`, `moving-low`).
- No test passes on a wall-clock limit. The 800 to 2500 ms drag bounds, the 1000 ms return to full and the baked-in
  drop-to-bake time are gone: each release is an `expect.poll` for full, and the drag's pace is only the test's own clock.
- The old module asserted nothing about the warm-up's levels, so the warm-up is not asserted here either. Its one job is the
  play that the stage measures (only the large-structure test plays; the others use the hook).
- The small trajectory is the same synthetic SrTiO3 walk at 8 cells per side (2,560 atoms, 20 frames), seeded; the large one
  is 22 cells (53,240 atoms). The values differ from the Python generator's: the random numbers are a seeded TypeScript
  generator (support/srtio3.ts), and the assertions are about the level, not the values.
- The two old generators were duplicates; the one copy is web/e2e/support/srtio3.ts, written once per worker and size under
  the test output folder.
- The node suite (tests/test_ts_moving_quality.py) covers the rules with a fake clock: known-slow from the median of full
  intervals, the step-down, the settle and the per-structure memory. The browser tests check the wiring only.

Waits kept in moving-quality.spec.ts, each with a comment in the file:

- `WARM_MS` = 1200 ms of play at full quality (`warmUp`, large-structure test only): the stage must measure full frames
  before a moving level is drawn for a structure that is slow. The play's length is what teaches it.
- `POLL_MS` = 20 ms between the levels read in `sampleFor` (the hold, the glide, the play): the sample windows.
- `DRAG_MS` = 1000 ms in `DRAG_STEPS` = 60 paced moves (`pressThumbAndDrag`, `trackballDrag`): the test's own clock for
  the per-move sample count. No pass condition depends on it.
- `HOLD_MS` = 400 ms for W (`holdW`), `GLIDE_MS` = 500 ms after the fit key, and `PLAY_MS` = 1500 ms of play after the
  scrub: the sample windows the old run used.
- Each release is an `expect.poll` for `full` with the expect limit (`STATE_LIMIT_MS`), not a deadline on the release.
- Test limit 180 s (`TEST_LIMIT_MS`), for the large-structure test only: the 53,240-atom drop and bake, then the run. A
  limit, not a wait.

Waits removed: the old `sleep(300)` after the warm-up, after the seek and after each release (camera and scrub) are gone;
each is replaced by the state it waited for (data-quality full, the head at frame 1, the playback paused). The old driver's
20 ms polling of `waitFor` is `expect.poll`. The warm-up play (1.2 s) is gone from the small-structure tests: the hook
replaces it.

## trajectory.spec.ts (27 old IDs, Playwright P5a)

The old module are deleted in the same change. Old count: 27
(collected before the deletion). Spec: trajectory.spec.ts,
under the describe "trajectories on the player". Only the three tests whose assertions depend on frame arrival or elapsed play time are tagged `@timing` (the timing project, one worker): 17 (streaming click), 16 (streaming never wraps) and 19 (pick flash). Each
test opens a fresh page of the hosted site (site-drop, as followview.spec.ts does) and drops its own files. The
trajectories are written under `testInfo.outputPath()`: `traj.xyz` by `scripts/make_trajectory.py` (as followview does),
the synthetic walks in TypeScript (seeded, so the values differ from the Python `random` ones, but no check reads a value:
each checks a count, a move, a readout or an equality).

| #   | Old test ID                                                                              | New test (spec, title)                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | test_the_player_appears_with_every_frame_paused_on_frame_one                             | trajectory.spec.ts, "the player appears with every frame, paused on frame one"                                                               |
| 2   | test_the_period_key_steps_a_frame_and_the_points_move                                    | trajectory.spec.ts, "the period key steps a frame and the points move"                                                                       |
| 3   | test_playing_advances_the_head_and_space_pauses_it                                       | trajectory.spec.ts, "playing advances the head and space pauses it"                                                                          |
| 4   | test_the_last_frame_is_reached_and_read_as_the_last                                      | trajectory.spec.ts, "the last frame is reached and read as the last"                                                                         |
| 5   | test_a_recompile_mid_play_keeps_the_head_and_the_points                                  | trajectory.spec.ts, "a recompile mid-play keeps the head and the points"                                                                     |
| 6   | test_a_recompile_while_paused_keeps_the_selection_on_the_head (the recompile half)       | trajectory.spec.ts, "a recompile while paused keeps the selection on the head"                                                               |
| 7   | test_a_recompile_while_paused_keeps_the_selection_on_the_head (the rebake half)          | trajectory.spec.ts, "a rebake while paused keeps the selection on the head" (split out, new here)                                            |
| 8   | test_a_late_frame_keeps_the_highlight_and_the_card_through_a_bake_and_a_recompile        | trajectory.spec.ts, "a late frame keeps the highlight and the card through a bake and a recompile"                                           |
| 9   | test_a_failed_read_on_a_late_frame_puts_the_highlight_back_on_frame_one                  | trajectory.spec.ts, "a failed read on a late frame puts the highlight back on frame one"                                                     |
| 10  | test_a_second_file_shows_its_own_count                                                   | trajectory.spec.ts, "a second file shows its own count"                                                                                      |
| 11  | test_a_revisited_file_starts_again_from_its_first_frame                                  | trajectory.spec.ts, "a revisited file starts again from its first frame"                                                                     |
| 12  | test_two_drops_back_to_back_show_the_last_files_count                                    | trajectory.spec.ts, "two drops back to back show the last file's count"                                                                      |
| 13  | test_a_gzip_trajectory_plays                                                             | trajectory.spec.ts, "a gzip trajectory plays"                                                                                                |
| 14  | test_a_trajectory_shows_the_loading_bar_until_its_first_frames_arrive                    | trajectory.spec.ts, "a trajectory shows the loading bar until its first frames arrive"                                                       |
| 15  | test_a_vasp_xdatcar_plays_with_its_frame_count_and_no_timestep                           | trajectory.spec.ts, "a VASP XDATCAR plays with its frame count and no timestep"                                                              |
| 16  | test_a_streaming_trajectory_never_wraps_before_its_read_ends                             | trajectory.spec.ts, "a streaming trajectory never wraps before its read ends"                                                                |
| 17  | test_a_paused_click_past_the_end_of_a_streaming_file_lands_on_the_limit_and_stays        | trajectory.spec.ts, "a paused click past the end of a streaming file lands on the limit and stays"                                           |
| 18  | test_a_pause_shows_the_head_frame_and_its_card_at_once                                   | trajectory.spec.ts, "a pause shows the head frame and its card at once"                                                                      |
| 19  | test_a_pick_flashes_its_folder_and_playback_leaves_the_dock_and_the_card_on_the_frame    | trajectory.spec.ts, "a pick flashes its folder, and playback leaves the dock and the card on the frame"                                      |
| 20  | test_the_whole_run_scene_moves_nothing_the_eye_sees                                      | trajectory.spec.ts, "the whole-run scene moves nothing the eye sees" (walker, then pair, as the driver)                                      |
| 21  | test_a_bond_breaks_and_re_forms_in_the_player                                            | trajectory.spec.ts, "a bond breaks and re-forms in the player"                                                                               |
| 22  | test_ignore_blips_in_the_motion_section_rebakes_without_a_read                           | trajectory.spec.ts, "ignore blips in the motion section rebakes without a read"                                                              |
| 23  | test_a_rebake_whose_worker_cannot_start_keeps_the_frames_and_the_player                  | trajectory.spec.ts, "a rebake whose worker cannot start keeps the frames and the player"                                                     |
| 24  | test_a_single_frame_dropped_after_it_has_no_player                                       | trajectory.spec.ts, "a single frame dropped after it has no player"                                                                          |
| 25  | test_the_loop_box_starts_ticked_and_a_click_unticks_it                                   | trajectory.spec.ts, "the loop box starts ticked, and a click unticks it"                                                                     |
| 26  | test_unticked_loop_stops_the_head_on_the_last_frame_and_the_bar_shows_play               | trajectory.spec.ts, "unticked loop stops the head on the last frame, and the bar shows play"                                                 |
| 27  | test_the_end_mode_is_kept_by_a_second_page_of_the_browser                                | trajectory.spec.ts, "the end mode is kept by a second page of the browser"                                                                   |
| -   | test_the_screenshots_are_taken_when_asked (skipped unless GEMMY_TRAJECTORY_SHOTS is set) | not a test: "the player appears..." (#1) and "the last frame is reached..." (#4) attach frame-1.png and last-frame.png to the report, always |

Coverage notes:

- The old driver's one page with 27 checks is now 27 small tests, each on a fresh page. Test 7 is new: the old recompile
  test also asserted the rebake, and it is split so each one fails on its own.
- Dropped from the old run: the screenshots of the loading bar, the walker's and the pair's whole-run scene (they were
  kept only when a folder was named and asserted nothing in the pytest run). The frame-1 and last-frame pictures are
  attached to the report instead.
- The desktop size (1280 x 800, light) is the spec's `test.use`, as in the old driver.
- The streaming tests sample the play state with `expect.poll` at a 20 ms interval (a poll cadence, not a wait on a clock).

Waits kept (a sleep is the test's own clock, each one is a `waitForTimeout` with a comment in the spec):

- 120 ms after each pick click (`pickAtom`): the old driver's pick probe reads the highlight after it. Used by tests
  6, 7, 8, 9 and 19 (every test that picks an atom).
- 300, 420 and 540 ms of play before each pause (test 18): the play window the pause is checked over.
- 2000 ms of play (test 19): the two seconds over which the readout and card changes are counted, and the dock is checked
  for flashes and mutations.
- 400 ms after the pick's flash ends (test 19): the dock's late updates have to pass before the mutation count's baseline is
  read; the check would count them as playback otherwise.
- 10 samples of 20 ms each while the read is held (test 16): the head plays on while the read is held, on the test's clock.

Every other wait is a state wait: `expect.poll` or `expect(...).toMatchObject` on the player, the readout, the motion
state, the attachment count, the highlight or the card, or a locator's own auto-wait.

## player.spec.ts (20 old IDs)

Old count: 20 (collected before the deletion). New: player.spec.ts,
20 tests. Only rows 8 and 9 are tagged `@timing` (one worker in the timing project): their assertions are the
elapsed time (a play for 300 ms, a pause held for 200 ms, step buttons held for 1000 ms). The other 18 check state and run in
the parallel default project. Each test opens a fresh page at its own viewport (the
desktop 1280 x 800, a 700 px window, the phone 393 x 852, touch only in the tap test) on view-closed, the page the old driver read
(`view.html`, the same stishovite compile). The old single run's state is not carried between tests: each test sets its own
five-frame trajectory through `window.__gemmyPlayback`, as the old driver did.

| #   | Old test ID                                                               | New test (spec, title)                                                                 |
| --- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1   | test_the_bar_is_level_on_the_desktop_when_there_is_room                   | player.spec.ts, "the bar is level on the desktop when there is room"                   |
| 2   | test_the_bar_goes_above_the_bottom_row_when_the_room_is_under_the_minimum | player.spec.ts, "the bar goes above the bottom row when the room is under the minimum" |
| 3   | test_the_controls_share_the_bar_center_line_in_both_themes                | player.spec.ts, "the controls share the bar center line in both themes"                |
| 4   | test_the_page_does_not_scroll_sideways_at_any_width                       | player.spec.ts, "the page does not scroll sideways at any width"                       |
| 5   | test_a_page_with_no_trajectory_shows_no_player_bar                        | player.spec.ts, "a page with no trajectory shows no player bar"                        |
| 6   | test_the_keys_do_nothing_without_a_trajectory                             | player.spec.ts, "the keys do nothing without a trajectory"                             |
| 7   | test_the_arrows_turn_the_view_and_leave_the_head                          | player.spec.ts, "the arrows turn the view and leave the head"                          |
| 8   | test_comma_and_period_step_a_frame_and_space_plays_and_pauses             | player.spec.ts, "comma and period step a frame, and space plays and pauses"            |
| 9   | test_the_step_buttons_step_repeat_when_held_and_stop_at_the_ends          | player.spec.ts, "the step buttons step, repeat when held, and stop at the ends"        |
| 10  | test_a_held_space_toggles_once_and_its_repeats_are_consumed               | player.spec.ts, "a held space toggles once, and its repeats are consumed"              |
| 11  | test_a_press_beside_the_play_head_grabs_the_thumb_and_does_not_jump       | player.spec.ts, "a press beside the play head grabs the thumb and does not jump"       |
| 12  | test_a_press_above_the_track_on_the_bar_row_seeks_there                   | player.spec.ts, "a press above the track on the bar row seeks there"                   |
| 13  | test_the_slider_keys_step_from_the_focused_thumb                          | player.spec.ts, "the slider keys step from the focused thumb"                          |
| 14  | test_scrubbing_pauses_a_playing_head_and_release_resumes_it               | player.spec.ts, "scrubbing pauses a playing head, and release resumes it"              |
| 15  | test_a_click_on_the_thumb_that_moves_nothing_resumes_a_playing_head       | player.spec.ts, "a click on the thumb that moves nothing resumes a playing head"       |
| 16  | test_a_touch_tap_on_the_phone_opens_the_speed_menu                        | player.spec.ts, "a touch tap on the phone opens the speed menu"                        |
| 17  | test_the_speed_menu_and_the_export_menu_shut_each_other_both_ways         | player.spec.ts, "the speed menu and the export menu shut each other, both ways"        |
| 18  | test_the_bar_reads_play_separator_speed_slider_then_the_stepper           | player.spec.ts, "the bar reads play, separator, speed, slider, then the stepper"       |
| 19  | test_the_paused_readout_shows_the_exact_padded_frame                      | player.spec.ts, "the paused readout shows the exact padded frame"                      |
| 20  | test_the_readout_counts_frames_from_one                                   | player.spec.ts, "the readout counts frames from one"                                   |

Not a test (the old GEMMY_PLAYER_SHOTS option, a review aid): player.spec.ts, "review screenshots of the player bar", skipped
unless that variable names a folder. It saves the 12 measured states, as the old driver did.

Changes in the port:

- Every assertion is an `expect`, with the old value and tolerance: `pytest.approx` is `expectNear` (abs 1e-6 by default,
  0.02 for the grab, 0.1 for the press above the track). The layout checks keep their failure lists; one `expect` reports all.
- Row 8 pauses with one Space press (the old driver held it; row 10 is the held one); the values are the same.
- The old `waitFor` polls are `expect.poll`, `toHaveText` or `toBeDisabled` on the state each step reads (the dock's
  `data-dock`, the popups, the readout, the playing flag).
- Fresh pages: the old `setViewport` (a device metrics change) is one context per viewport, and the page's `data-mode` is
  waited for when the page is ready.
- The phone's touch tap is a real `touchscreen.tap` in a context with touch (`PHONE_TOUCH`). Touch is off elsewhere: with
  touch on, the pointer is coarse and the step boxes measure 36 px, where the old phone measured 24.

Waits kept (the test's own clock, each marked in the spec):

- 300 ms in row 8: the play runs for this long, so the head has moved when the test reads it (at speed 1 it covers about nine
  frames). The check is that the head moved and that it plays, not the distance.
- 200 ms in row 8: the head must stay paused for this long after the pause.
- 1000 ms in row 9 (two holds): a step button held for a second repeats to the last frame (or back to the first) and stops
  there; the hold is the input, not a wait for the page.

Waits removed: the 50 ms after a scrub release (row 14 polls `playing`) and the two 50 ms after each calibration click in row
15 (the pointer event is handled before the mouse call returns, so the read is taken at once).

## Audit wave 1: class C and class D rows of the e2e audit

Each row names the old test (spec, title) and what covers it now. A row says "deleted" only when a test that stays covers
the page or the state the old test read. Deleted tests are gone from their spec.

Deleted (class C): the old test checked nothing a kept test does not check.

| Old test (spec, title)                                                                     | Action  | What covers it now                                                                                                                                                          |
| ------------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| setup.spec.ts, "the view-stishovite page opens and reveals its viewer without page errors" | deleted | single-file.spec.ts, "view-stishovite: the steps match the golden" and its layout test (the openers wait for data-ready; the file's fixture fails a test with a page error) |
| setup.spec.ts, "the site-front page opens and reveals its viewer without page errors"      | deleted | drops.spec.ts, "site-front: the steps match the golden" and the axis triad loop (`open` waits for data-ready; the fixture checks page errors)                               |
| setup.spec.ts, "the site-drop page opens and reveals its viewer without page errors"       | deleted | drops.spec.ts, "the page steps match their golden (steps.json, renderer.txt)" and the axis triad loop                                                                       |
| setup.spec.ts, "the view-drop page opens and reveals its viewer without page errors"       | deleted | single-file.spec.ts, "view-drop: the steps match the golden" (the file's fixture checks page errors)                                                                        |
| setup.spec.ts, "the view-closed page opens and reveals its viewer without page errors"     | deleted | single-file.spec.ts, "view-closed: the steps match the golden" (the file's fixture checks page errors)                                                                      |
| setup.spec.ts, "the site-panel page opens and reveals its viewer without page errors"      | deleted | panel.spec.ts, "site-panel: the steps match the golden" (`openPage` waits for the start screen, then opens the card)                                                        |
| setup.spec.ts, "the site-example page opens and reveals its viewer without page errors"    | deleted | panel.spec.ts, "site-example: the steps match the golden"                                                                                                                   |
| smoke.spec.ts, "the hosted viewer opens and draws its scene without page errors"           | kept    | Not deleted. It is the only test of the `?scene=` source (web/src/view/scene/source.ts, no Vitest test). openSite opens the hosted site without a scene query.              |
| drops.spec.ts, "the site-drop run's exported SVG has only colors SVG tools read"           | deleted | The site-drop golden has no svg step (tests/fixtures/browser/site-drop/steps.json), so the check held over nothing; "the page steps match their golden" covers the run      |
| single-file.spec.ts, "view-drop: the export SVG has only colors SVG tools read"            | deleted | The view-drop golden has no svg step, so the check held over nothing; "view-drop: the steps match the golden" covers the run                                                |
| single-file.spec.ts, "view-closed: the export SVG has only colors SVG tools read"          | deleted | The view-closed golden has no svg step; "view-closed: the steps match the golden" covers the run                                                                            |
| panel.spec.ts, "site-panel: the exported SVG has only colors SVG tools read"               | deleted | The site-panel golden has no svg step; "site-panel: the steps match the golden" covers the run                                                                              |
| panel.spec.ts, "site-example: the exported SVG has only colors SVG tools read"             | deleted | The site-example golden has no svg step; "site-example: the steps match the golden" covers the run                                                                          |
| panel.spec.ts, "site-panel: the axis triad is never shown on the start screen"             | deleted | drops.spec.ts, "the axis triad is never shown on the start screen (site-panel)": the loop now holds site-panel and site-example                                             |
| panel.spec.ts, "site-example: the axis triad is never shown on the start screen"           | deleted | drops.spec.ts, "the axis triad is never shown on the start screen (site-example)" (the same loop)                                                                           |
| pdb.spec.ts, "review screenshots of the chooser and the no-cell notes"                     | deleted | No assertions (skipped unless GEMMY_PDB_SHOTS is set). The chooser and no-cell checks are the PDB and GRO tests of pdb.spec.ts                                              |
| player.spec.ts, "review screenshots of the player bar"                                     | deleted | No assertions (skipped unless GEMMY_PLAYER_SHOTS is set). The player bar checks are in player.spec.ts                                                                       |

Rewritten (class D). Each reads the export's state through the page hook `__gemmySvg` (web/src/app/shell/test-hooks.ts `svgExport`,
used through web/e2e/support/svg.ts): the path count `paths`, the flags `displayBox` and `triad` (whether that element is
in the export), and `objects` (the trace's object table, each with its scene color as RGB). The hook's fields are new in
this wave: `displayBox` and `triad` on the traced result (web/src/view/trace/traced.ts).

Two findings that shaped the rewrites. The object table keeps hidden objects (a hidden bond or polyhedron keeps its id),
so with Bonds or Shapes off the table is unchanged and the hide tests read `paths` (the path count the old regex
counted, now without parsing the text). The Display box on the whole-cell page changes no path count (its line
coincides with the unit cell's), so that test reads the `displayBox` flag.

| Old test (spec, title)                                                                            | What it asserts now                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| capture.spec.ts, "the Axes toggle puts the triad in the SVG or leaves it out"                     | `triad` is on with Axes and off without; the objects are the same                                                                                                              |
| capture.spec.ts, "the Display box toggle draws one solid lighter path in the SVG"                 | `displayBox` is on with the toggle and off without; the objects are the same                                                                                                   |
| capture.spec.ts, "a Display box equal to the unit cell is drawn in the SVG when the toggle is on" | the same as the row above, on the whole-cell page                                                                                                                              |
| drops.spec.ts, "the exported SVG has only colors SVG tools read (SVG export of the view page)"    | every object of the view page has a color, and each channel is from 0 to 1 (RGB)                                                                                               |
| drops.spec.ts, "the exported SVG of the hosted site's card has only colors SVG tools read"        | the same on the hosted card (site-front, its example open)                                                                                                                     |
| followview.spec.ts, "an SVG export at the last frame differs from frame one"                      | the objects' centers at the last frame differ from frame one                                                                                                                   |
| show.spec.ts, "Bonds off hides the bonds on the stage and in the SVG export"                      | `paths` is smaller with Bonds off (the stage flag is still read)                                                                                                               |
| show.spec.ts, "ticking Bonds back restores the bonds exactly"                                     | the whole export state after the tick back equals the first export's                                                                                                           |
| show.spec.ts, "Bonds off keeps the displacement arrows on the stage and in the SVG export"        | `paths` is smaller with Bonds off and still above zero (the arrows); with Atoms and Shapes off too, bonds on draws more paths than bonds off                                   |
| show.spec.ts, "Shapes off hides the polyhedra on the stage and in the SVG export"                 | `paths` is smaller with Shapes off (the stage flag is still read)                                                                                                              |
| show.spec.ts, "ticking Shapes back restores them exactly"                                         | the whole export state after the tick back equals the first export's                                                                                                           |
| panel.spec.ts, "site-panel: a window of one cell draws fewer instances than the wider one"        | renamed "compiles fewer bonds": the compiled scene's bond count (`__gemmyBondStyles`) is smaller at one cell than at the wider window; the GL instance count is no longer read |

## Audit wave 2: motion specs

Rows for the class B tests of trajectory.spec.ts, moving-quality.spec.ts, player.spec.ts (and the followview and keep-centered
specs, which moved nothing). The browser test is deleted and its rule is checked in the Vitest file named here. The browser
tests not listed as moved are kept, with the reason below the table.

| Old spec, test                                                                               | New test (Vitest file, test)                                                                                                   |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| moving-quality.spec.ts, "the scrub: ... › the release returns data-quality to full"          | moving-quality-settle.test.ts, "a scrub's release draws moving for 150 ms, then full"                                          |
| moving-quality.spec.ts, "the camera: ... › the fly release returns data-quality to full"     | moving-quality-settle.test.ts, "a held fly key draws moving, and its release returns to full 150 ms after the last held frame" |
| moving-quality.spec.ts, "the camera: ... › the drag release returns data-quality to full"    | moving-quality-settle.test.ts, "a trackball drag's release draws moving for 150 ms, then full"                                 |
| player.spec.ts, "the readout counts frames from one"                                         | player-bar-rules.test.ts, "the readout counts frames from one"                                                                 |
| trajectory.spec.ts, "the last frame is reached and read as the last"                         | trajectory-browser-rules.test.ts, "a seek to the last frame lands on it and reads it as the last"                              |
| trajectory.spec.ts, "unticked loop stops the head on the last frame, and the bar shows play" | trajectory-browser-rules.test.ts, "an unticked loop stops the head on the last frame, and does not play on"                    |
| keep-centered.spec.ts, "with keep centered off, the molecule crosses the face"               | keep-centered.test.ts, "with keep centered off, the molecule crosses the face"                                                 |
| keep-centered.spec.ts, "a molecule is kept centered by default, so no atom leaves the box"   | keep-centered.test.ts, "is on by default, so no atom leaves the box" (the browser test is kept as the wiring test, see below)  |

Kept, not moved (class B, the reason is what the Vitest harness cannot reach):

- moving-quality.spec.ts "playing keeps data-quality full": kept as the wiring of the moving quality to the page's play
  state; the rule is in moving-quality-settle.test.ts "playing a slow structure draws full throughout".
- player.spec.ts "a page with no trajectory shows no player bar", "the keys do nothing without a trajectory", "the paused
  readout shows the exact padded frame": kept as the page's wiring (bar, keys, readout text); the rules are in
  player-bar-rules.test.ts.
- trajectory.spec.ts "a bond breaks and re-forms in the player": kept as the page wiring of the bake's alive count; the
  bake's runs are in trajectory-browser-rules.test.ts.
- trajectory.spec.ts "the loop box starts ticked, and a click unticks it": kept as the Loop box wiring; the end mode's
  default is in playback.test.ts ("is loop until it is chosen").
- trajectory.spec.ts "a trajectory shows the loading bar until its first frames arrive": kept (the hold is a page hook and
  the bar is DOM); the loading rule is in playback.test.ts ("is loading until a frame past the first arrives").
- trajectory.spec.ts "a recompile mid-play keeps the head and the points", "a recompile while paused keeps the selection on
  the head", "a rebake while paused keeps the selection on the head", "a late frame keeps the highlight and the card through
  a bake and a recompile", "a failed read on a late frame puts the highlight back on frame one": kept. The highlight, the
  card and the drawn positions are set by presenter.ts, which imports the WebGL renderer (view/render/draw.ts) and the picking
  module at load; no Vitest harness runs the presenter without a renderer.
- trajectory.spec.ts "a second file shows its own count", "a revisited file starts again from its first frame", "two drops
  back to back show the last file's count": kept. These run the page's drop, file menu and read path (trajectory-load.ts
  with the file island), which no Vitest harness drives.
- trajectory.spec.ts "a VASP XDATCAR plays with its frame count and no timestep": kept for the readout title; the frame
  count and the no-timestep rule are in xdatcar.test.ts.
- trajectory.spec.ts "the whole-run scene moves nothing the eye sees": kept; the swap's camera, zoom, frustum and box are
  read from the stage's last swap (the WebGL stage).
- trajectory.spec.ts "ignore blips in the motion section rebakes without a read": kept; "no read" is the page's file-read
  counter.
- trajectory.spec.ts "a single frame dropped after it has no player": kept as the page's drop wiring (the bar and the
  motion attribute).
- followview.spec.ts "the details card shows the shown frame's coordinates": kept; the card's rows come from the picked
  atom's drawn position at a frame, which needs the picking state and the drawn scene.
- keep-centered.spec.ts "a molecule is kept centered by default, so no atom leaves the box": kept as the one thin wiring
  test of the page (its config unset, the drop, the drawn points through positionOf); its rule is in keep-centered.test.ts.

## Audit wave 2: style specs

Class B rows of the e2e audit for scheme.spec, labels.spec, show.spec, capture.spec and trace.spec (31 tests). Thirteen
browser tests moved to Vitest; the rest are kept as one wiring test per feature (reduced to one scheme or one tick where
the logic was the only thing the long version checked), or because their logic is not reachable in Vitest (listed below).

| Old test (spec, title)                                                                                                           | Now                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| scheme.spec, "the untouched PDB › the Atoms scheme row offers Auto, then every scheme"                                           | scheme-colors.test.ts, "the color scheme choices › the Atoms scheme offers Auto, then every scheme in the registry's order"                                                                |
| scheme.spec, "crystal and silica › a crystal follows every scheme"                                                               | scheme-colors.test.ts, "crystal and silica › a crystal's polyhedron takes its center's color in every scheme"                                                                              |
| scheme.spec, "a polyhedron set by hand › a polyhedron color set by hand survives every switch"                                   | scheme-colors.test.ts, "a polyhedron set by hand › a polyhedron color set by hand survives every scheme"                                                                                   |
| scheme.spec, "bonds › the Bonds scheme row is by atoms, gray or white"                                                           | scheme-colors.test.ts, "the color scheme choices › the Bonds scheme offers By atoms, Gray and White, in that order"                                                                        |
| scheme.spec, "bonds › a bond color set by hand survives the bonds and the atoms scheme, and a reset returns the bonds to halves" | scheme-colors.test.ts, "bonds › a bond color set by hand is one piece in that color under every bond scheme, and a reset returns it to halves"                                             |
| labels.spec, "labels and their elements › a small PDB has one folder per label and no filter box"                                | labels-panel.test.ts, "labels and their elements › a small PDB has one folder per label, with its element and count, and no filter box"                                                    |
| labels.spec, "labels and their elements › Open with no pick draws the label as unknown"                                          | labels-panel.test.ts, "opened with no pick, a label with no element is drawn as the unknown element"                                                                                       |
| labels.spec, "labels and their elements › bonds have element and label rules, and a label rule makes the element rule mixed"     | existing: style-pane.test.ts, "has the element and label tabs, and an exception makes the element rule mixed" and "replaces the automatic rules on Re-detect, and marks the detected ones" |
| show.spec, "the Visible objects summary reads None with all three off, and follows the ticks while shut"                         | show-folders.test.ts, "the Visible objects summary reads None with all three off, and the folder stays shut"                                                                               |
| show.spec, "the Visible boxes summary follows its ticks"                                                                         | show-folders.test.ts, "the Visible boxes summary reads the ticks, and None with both off"                                                                                                  |
| trace.spec, "the SVG export has the canvas dashes on frame one"                                                                  | trace-dashes.test.ts, "the SVG export has the canvas's dashes on frame one, at rest"                                                                                                       |
| trace.spec, "the SVG export has the canvas dashes on frame two"                                                                  | trace-dashes.test.ts, "a stretched frame has the dashes the rest frame has on the canvas, and the SVG export shows the same count"                                                         |
| trace.spec, "the stretched frame has the dashes the rest frame has"                                                              | trace-dashes.test.ts, the same test as the row above (the canvas count at rest and stretched, and the SVG count)                                                                           |

Kept (class B, one wiring test per feature, or no Vitest target). A kept test whose steps were cut keeps its title.

| Test (spec, title)                                                                                                               | Why it stays                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| scheme.spec, "the untouched PDB follows a scheme, its config holds the choice, and it returns to Auto"                           | wiring of the Atoms scheme choice (cut to Jmol and Auto); the per-label colors are scheme-colors.test.ts                                                                                               |
| scheme.spec, "labels and elements › a label color and an element color set by hand are kept through every switch"                | wiring of the Labels and Elements edits through the page (cut to Jmol); the layers are scheme-colors and labels-panel                                                                                  |
| scheme.spec, "a polyhedron follows its center through the scheme, the element color and the label color, and a reset returns it" | wiring of the shape folder and the Reset colors button                                                                                                                                                 |
| scheme.spec, "a ring follows its first atom and an element color set by hand"                                                    | wiring of the ring rule (cut to Jmol); the ring color rule is scheme-colors.test.ts                                                                                                                    |
| scheme.spec, "bonds are two halves in the atoms' colors, or gray, or white, and the config holds the choice"                     | wiring of the Bonds scheme row and its config; the halves rule is scheme-colors.test.ts                                                                                                                |
| scheme.spec, "undoing a scheme change restores the scheme and its colors"                                                        | undo by the keyboard (the spec presses the key); the immutable change is scheme-colors.test.ts                                                                                                         |
| scheme.spec, "export then import keeps following the scheme, and a config with no scheme opens in Auto"                          | wiring of the export menu and the import of a dropped config; the export shape is scheme-colors.test.ts                                                                                                |
| scheme.spec, "a stored choice seeds a new tab whose config has none"                                                             | the seed runs in the compiler entry on a parsed structure (web/src/build/compiler/entry.ts defaultConfig), and the stored value reads in storedChoice (scheme-colors.test.ts); this is the page wiring |
| labels.spec, "the Elements tab styles every label of an element, and a label can override one field"                             | wiring of the Elements tab and the Labels tab edits through the page; the layers are labels-panel and style-pane.test.ts                                                                               |
| labels.spec, "changing the element of a label recolors it and writes labels.elements"                                            | wiring of the element picker on the Labels tab; the write is labels-panel and style-pane.test.ts                                                                                                       |
| labels.spec, "a file of many labels has a filter box that cuts the folders"                                                      | wiring of the filter box text row; the filter and the natural order are labels-panel.test.ts                                                                                                           |
| labels.spec, "the card lists only the labels with no element, and a pick is written to the config"                               | wiring of the card, the element search and Open; the list and the pick are labels-panel.test.ts                                                                                                        |
| labels.spec, "a second rule for a pair is the folder shown last of its pair, and titled by its window"                           | the flash and open state of the new folder are DOM; the order and titles are style-pane.test.ts                                                                                                        |
| show.spec, "the folders start collapsed, with their summaries and rows"                                                          | wiring of the View folders into the dock; the folder defaults are show-folders.test.ts                                                                                                                 |
| show.spec, "the Visible objects summary follows its ticks, and reads the ticks when open"                                        | wiring of a tick click into the summary; the summary rule is show-folders.test.ts and style-panel-model.test.ts                                                                                        |
| trace.spec, "the player is on frame one, and the bond has dashes on the canvas"                                                  | wiring of the trace hook and the player to the canvas pieces                                                                                                                                           |
| trace.spec, "a hidden bond has no dashes on the canvas or in the SVG"                                                            | the bond is hidden on frame three by the whole-run bake (the alive runs), which has no node test of that frame; kept                                                                                   |
| capture.spec, "set changes the state"                                                                                            | window.gemmy.set is a facade over the page's signals and the DOM (web/src/app/shell/capture-api.ts reads `document` at import); no pure part to move; kept                                             |

## Audit wave 2: loading specs

Class B rows of drops.spec.ts, format.spec.ts, pdb.spec.ts and binary.spec.ts (audit wave 2). Each old browser test that
was deleted names the Vitest test that now runs its rule on the same values. Browser tests that stay are listed in the
report with their reason (the wiring of one feature, or logic that needs a browser).

| Old spec, title                                                                           | New test (Vitest file, test)                                                                                                                                                             |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| drops.spec.ts, "an informative file applies its saved map, with a toast that offers Undo" | load-drops.test.ts, "a saved type map's note > says which map was used, for which file, and offers Undo"                                                                                 |
| drops.spec.ts, "a second note replaces the first and its action"                          | load-drops.test.ts, "a saved type map's note > replaces the first note, its text and its Undo, with the second"                                                                          |
| drops.spec.ts, "a file with only type ids is not applied by its saved map"                | load-drops.test.ts, "a saved type map and a file with other type ids > does not match the map to a file whose type ids differ"                                                           |
| drops.spec.ts, "a POSCAR with its config compiles with that config"                       | load-drops.test.ts, "a config picked for a structure by its name > takes POSCAR.toml for a POSCAR" (its compile equality is the kept "a dropped structure draws what the example draws") |
| format.spec.ts, "a POSCAR with no name has no guess and opens as VASP"                    | load-files.test.ts, "a format guess from a file's head > a POSCAR with no name has no guess"                                                                                             |
| pdb.spec.ts, "a GRO dropped alone opens"                                                  | load-files.test.ts, "a GRO's elements > come from its atom names: the water's O and H"                                                                                                   |
| pdb.spec.ts, "an XYZ water with no lattice opens in a made-up box and says so"            | load-files.test.ts, "an XYZ with no lattice > has its three atoms and no cell to show, so it opens in a made-up box"                                                                     |

Rules that the new Vitest files now check, whose browser test stays as the wiring: the presets file refusal ("a bad presets
import says why"), the scene sidecar refusal and the config error prefix ("a scene among the sidecars is refused", "a config
error starts with the config file's name"), the bad label ("a bad label keeps the form and saves nothing"), the file tab rules
("New tab opens the start screen once, and is transient", "closing the current file moves to its right neighbor"), the
format guess of a dump ("a LAMMPS dump with no name is preselected and plays"), and the DCD alone message ("a DCD dropped
alone says it needs its topology"). Each new test is in web/test/main/load-drops.test.ts or web/test/tab/load-files.test.ts.

## Audit wave 2: panel and cell specs

Class B rows of web/e2e/cell.spec.ts and web/e2e/panel.spec.ts (the audit table, "logic read through a hook"). Each moved
test checks the same values as the browser test it replaces. Where the browser test stays as a wiring test, its row says so.

### Browser tests deleted (logic moved to Vitest)

| Old test (spec, title)                                                                                 | New test (Vitest file, test name)                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cell.spec.ts, "the Cell section is Periodic, From, To, Reset box and Whole molecules, in that order"   | cell-window.test.ts, "the Cell section's rows (cell-nodes.ts)" › "lists Periodic, the Display box with From, To and Reset box, then Whole molecules"                       |
| cell.spec.ts, "the unit cell is on and the display box off by default, and the scene holds the window" | cell-window.test.ts, "the unit cell's start and the per-file state (cell-box.ts)" › "is on and the display box off at the start (state.ts)"                                |
| cell.spec.ts, "with the display box the unit cell, it is still drawn as a solid outline"               | cell-window.test.ts, "the display box and Reset box" › "is the unit cell again after Reset box, which writes no box"                                                       |
| cell.spec.ts, "a unit cell the user hid stays hidden for the next crystal"                             | cell-window.test.ts, "the unit cell's start and the per-file state (cell-box.ts)" › "keeps a unit cell the user hid hidden for the next crystal"                           |
| cell.spec.ts, "a reset dot starts hidden at its default, and shows once the value is off it"           | panel-controls.test.ts, "the reset dot's rule (pane-model.ts isChangedFromDefault)" › "shows the dot while the value is off its default" and "shows no dot at the default" |
| panel.spec.ts, "site-panel: the exported JSON holds the edited values"                                 | panel-controls.test.ts, "the config export of edited values" › "writes the JSON with the green polyhedron and the bond's max"                                              |

### Browser tests kept as wiring (the logic is now in Vitest; the browser test is unchanged unless its row says what changed)

| Old test (spec, title)                                                                                   | Kept as                                                                                                  | New logic test (Vitest file, test name)                                                                                                                        |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cell.spec.ts, "the clipboard warning of Copy link stays past five seconds"                               | the click on Copy link shows the warning (the 6 s wait is dropped)                                       | cell-share.test.ts, "Copy link's clipboard note" › "keeps the warning on the message line past five seconds"                                                   |
| cell.spec.ts, "the display box is drawn when it is on, and is twice as long as the unit cell along a"    | the Display box tick reaches the stage's reading (its length is still read, once)                        | cell-window.test.ts, "the display box and Reset box" › "is twice the unit cell along a when the window is a = [0, 2]"                                          |
| cell.spec.ts, "a made-up box starts with the unit cell off, and says so in the Cell section"             | the page's note and the unit cell's box (wiring)                                                         | cell-window.test.ts, "the Cell section's rows" › "puts the made-up box's note after Periodic, with its text"; "starts a made-up box with its unit cell hidden" |
| cell.spec.ts, "a unit cell the user turned on stays on when a no-cell tab is revisited"                  | the page's tabs keep the user's unit cell (wiring)                                                       | cell-window.test.ts, "keeps a unit cell the user turned on when a no-cell tab is revisited"                                                                    |
| cell.spec.ts, "keep molecules whole: a water across a face opens whole, and splits with the row off"     | the Whole molecules tick reaches the compiled atom positions (wiring)                                    | chemfiles.test.ts (existing), "whole molecules" › "a residue is kept whole by its center, and a lone ion stays where it is" (same water, same values)          |
| panel.spec.ts, "site-panel: a color pick redraws the polyhedra in that color"                            | the color row's value and the redraw (wiring)                                                            | panel-controls.test.ts, "a color's text in the panel" › "is eight digits while the row takes alpha, the solid green"                                           |
| panel.spec.ts, "site-panel: a hex typed in the color field is the color, and the hue bar moves it"       | the typed hex reaches the color row; the hue drag is a real pointer (wiring)                             | panel-controls.test.ts, "takes a typed six-digit hex as the color, keeping the alpha of the color it replaces"                                                 |
| panel.spec.ts, "site-panel: the exported TOML holds the edited values"                                   | the Export config (TOML) button saves the file (wiring)                                                  | panel-controls.test.ts, "the config export of edited values" › "writes the TOML with the green polyhedron, the bond's max and no supercell"                    |
| panel.spec.ts, "site-panel: an edited atom radius shows its reset dot, and the dot restores the default" | the dot shows after a real edit and the reset restores it (wiring)                                       | panel-controls.test.ts, "the reset dot's rule" (both tests)                                                                                                    |
| cell.spec.ts, "the details card says the box is made up while the structure is open"                     | the details card toggle and its note (wiring; the note text is NO_CELL_NOTE in core/geom/made-up-box.ts) | none new: the constant is the card's text                                                                                                                      |

### Browser tests kept with the reason (no pure function reaches them)

- cell.spec.ts, "the panel runs View, Cell, Atoms, Bonds, Shapes" and "the Motion section follows Shapes on a trajectory":
  the section order is the order of JSX in inspector.tsx and sections.tsx, not data; no Vitest can read it without a DOM.
- cell.spec.ts, "a unit cell the user turned on stays on when a no-cell tab is revisited" and the made-up box test: kept as
  wiring of the tabs and the Cell section (the logic is in cell-window.test.ts).
- panel.spec.ts, "site-example: opens its structure with the style sections and the color-scheme dropdown" and "site-panel:
  the style button opens the dock at its sections": the section list of the dock (JSX order, as above).
- panel.spec.ts, "site-panel: a bond window is typed from the keyboard and read back as typed": the window's text is a
  Tweakpane field the page writes and reads back; the parse and the format are in the field, not a pure function.
- panel.spec.ts, "site-panel: a style edit keeps the selected object by its identity": the selection card's text after a real
  edit; the key round trip (app/stage/selection-key.ts) has no test of the edit's effect on the selection.
- panel.spec.ts, "site-panel: outlines off disables the width and keeps its value": the disabled state is written to the
  DOM row by the adapter.
- panel.spec.ts, "site-panel: a bond for a new pair is saved in its sorted place and expanded": the rows and the draft's
  open state are read from the rendered folders.
- panel.spec.ts, "site-panel: a hex typed in the color field..." hue drag: a real pointer drag on the picker (kept above).
