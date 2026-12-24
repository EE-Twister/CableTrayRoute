/**
 * Three lines of help for each page in NAV_ROUTES: what to enter, what comes out, and what it means.
 *
 * scripts/generatePageShell.mjs writes a page's lines under its heading and writes all of them into
 * help.html, so no page loads this file. After a change, run `node scripts/generatePageShell.mjs`.
 * tests/pageHelp.test.mjs fails when a page has no entry.
 *
 *   enter   the inputs that matter, and where each one is found
 *   get     what the page shows or makes
 *   means   how to read the result, and what it does not cover
 *   open    false on a page that is mostly a table or a drawing: its help starts closed, so that the
 *           work stays near the top
 */
export const PAGE_HELP = Object.freeze({
  'index.html': {
    enter: 'Nothing is needed here. Open or start a project, or open any tool from the menu and use it on its own.',
    get: 'Your saved projects, the steps of the project path and what each one still needs.',
    means: 'A tick means the data for that step is there and has been checked by the page. It does not mean that an engineer has approved it.',
    open: false
  },
  'workflowdashboard.html': {
    enter: 'Nothing is needed for the figures: they come from the open project. To release a package, enter the revision, the author and the status.',
    get: 'How much of each step is done, the next step, what every study answered, a code compliance matrix and the history of released packages.',
    means: 'Work on the first blocker first, because later steps use its result. A gate that is closed says that data is missing or out of date, not that the design is wrong.',
    open: false
  },
  'scenarios.html': {
    enter: 'Pick a baseline scenario A and a scenario B from the project, or make a copy of A here and change it on the other pages.',
    get: 'Which records differ, with the old and new values, the results of both side by side, and which studies the changes affect.',
    means: 'A difference is B compared with A. Results that are marked out of date were run before the last change, so rerun that study before you choose.'
  },
  'equipmentlist.html': {
    enter: 'One row for each item: tag, description, voltage and location at least. You can also import a list from Excel or CSV.',
    get: 'The equipment register that the Load List, One-Line, arrangements and reports read, with a bar for each kind of value that is still missing.',
    means: 'The tag ties the pages together, so keep it the same everywhere. Tag and voltage come first. A full bar means that the value is entered, not that a rating has been checked.',
    open: false
  },
  'equipmentarrangements.html': {
    enter: 'The size of the room, its walls and doors, and the equipment with width, depth, height, voltage and the side it faces.',
    get: 'A plan and an elevation to scale, with the clear space in front of each item.',
    means: 'Red marks a working space or an access route that is smaller than NEC 110.26 asks for, or that something stands in. Check the voltage and the facing side first, since both set the depth.',
    open: false
  },
  'mcclineup.html': {
    enter: 'Voltage, bus ratings, available fault current and section sizes, then the buckets. The buckets can be built from the Load List.',
    get: 'The front elevation of the lineup, a simple one-line, and checks on space and on what a supplier needs to quote.',
    means: 'A section that is over its usable height needs a bucket moved. The open checks are data to settle before purchase, not faults in the lineup.',
    open: false
  },
  'loadlist.html': {
    enter: 'One row for each load: tag, source, voltage, power in kW or hp, power factor, and the demand and load factors.',
    get: 'The demand on each source, split by load type, and the full-load current of each load.',
    means: 'The longest bar is the heavy source, and its colors say what drives it. The One-Line, the Demand Schedule, Voltage Drop and the MCC and panel pages read these loads.',
    open: false
  },
  'oneline.html': {
    enter: 'Drag sources, buses, equipment and loads onto the sheet, connect them, and enter ratings and impedances in the properties of each.',
    get: 'The network that Load Flow, Short Circuit, Arc Flash and TCC all use, and the rows it can add to the schedules.',
    means: 'What is not connected or has no rating is left out of a study or stops it. Review Schedule Changes shows what would change before anything is written.',
    open: false
  },
  'datamanager.html': {
    enter: 'Filter the One-Line components, tick the ones to change, then pick a field and a value. Or send the table to Excel, edit it and import it again.',
    get: 'The common data of every component in one table, and a list of the changes to review before they are applied.',
    means: 'Changes go straight to the One-Line of the active scenario and make studies that used the old values out of date. A component with a row in the Equipment List, Load List or Panel Schedule shares its voltage and tag with that row, so both change.',
    open: false
  },
  'designsynthesis.html': {
    enter: 'The supply and its limits, the design criteria, the equipment with its locations, and the corridors that cables may use.',
    get: 'A first proposal for the distribution system: sources, panels, feeders and routes, with the reason for each choice.',
    means: 'It is a starting point for an engineer to review. Protective devices and catalog items are screening candidates. Nothing reaches the schedules until you apply it.',
    open: false
  },
  'switchingprocedures.html': {
    enter: 'A title, who prepares and who reviews, then one step at a time: the kind of step, the device from the One-Line or a tag you type, and what is done to it.',
    get: 'A numbered procedure to review, print and record, and a chart of what is open, closed or grounded after each step.',
    means: 'The checks look at the order of steps and at devices that are missing. This is a planning record: it does not confirm that anything is de-energized or safe to work on.'
  },
  'demandschedule.html': {
    enter: 'The loads come from the Load List, or type a few here. Choose NEC 220 or IEC diversity, the occupancy for lighting and the service voltage.',
    get: 'The demand in kVA and amps, the next standard main, and what each kind of load adds.',
    means: 'The demand is what the service has to carry. A load whose type is not recognized is taken at 100 percent, so check its category if the total looks high.'
  },
  'cableschedule.html': {
    enter: 'One row for each cable: tag, from, to, conductors, size, insulation, voltage, load current and length. Raceways can be typed or come from Optimal Route.',
    get: 'The cable list that fill, voltage drop, short circuit damage checks, pull cards and cost all read, with a flag on rows that need attention.',
    means: 'The chip under each tag gives the check that is nearest its limit: the load against the ampacity, or the voltage drop. Above 100% the cable is too small. “No length” or “No load current” means that it isn’t checked.',
    open: false
  },
  'panelschedule.html': {
    enter: 'The panel’s voltage, phases, main rating and number of circuits, then the tag of a load on each breaker. Loads that the Load List feeds from the panel can be placed with one button.',
    get: 'The amperes on each phase against the main, breakers that are smaller than their load, and the circuit directory.',
    means: 'The phase with the longest bar decides. Move single-phase loads off it until the phases are even, and keep it under the main.',
    open: false
  },
  'racewayschedule.html': {
    enter: 'One row for each ductbank, tray and conduit: tag, size, and the start and end point as X, Y and Z.',
    get: 'A plan drawn from the points, with gaps and open ends marked, and the raceways that Optimal Route, Tray Fill, clash checks, supports and the hardware list use.',
    means: 'Without start and end points a raceway cannot be routed, checked for clashes or counted for hardware. Use one origin for all points.',
    open: false
  },
  'ductbankroute.html': {
    enter: 'Cover depth, concrete, soil and earth temperature, the conduits by row and column, and the cable with its current in each conduit.',
    get: 'Whether every cable fits its limit and which one is closest, with conduit fill, temperatures and a heat map.',
    means: 'A cable passes when its current is below its ampacity in this bank. The center conduits run hottest, so move the heaviest cables outward before you increase a size.',
    open: false
  },
  'cabletrayfill.html': {
    enter: 'Inside width and load depth of the tray, the tray type, and each cable with its conductors, size, outside diameter and weight. The conductors and the size are enough to start from typical values.',
    get: 'A cross-section to scale, the share of the NEC 392.22 allowance that the cables use, and the weight per foot.',
    means: 'At 100% of the allowance the tray is at the code limit, and the rule behind it is named below the answer. Packing density only shows how crowded the tray looks, so a tray may pass at a high density and fail at a low one.'
  },
  'conduitfill.html': {
    enter: 'Conduit type and trade size, then each cable with its outside diameter from the data sheet. Without one, enter the conductors and the size to start from a typical diameter.',
    get: 'A cross-section to scale, the fill against the limit in use, and the smallest size that passes.',
    means: 'NEC Chapter 9 allows 53 percent for one cable, 31 for two and 40 for three or more. Also look at the jam ratio when three cables of one size are pulled together.'
  },
  'conduitbend.html': {
    enter: 'For each run: trade size and the bends in order, with their heights and angles. Coordinates are only needed for the 3D view. In a project, a run can take a conduit of the Raceway Schedule.',
    get: 'Mark spacing and shrink for each bend, the total degrees of the run and the smallest pull box.',
    means: 'More than 360 degrees between pull points is not allowed (NEC 358.26), so add a pull point. The marks are for bending in the field: check them against the bender’s own chart.'
  },
  'supportspan.html': {
    enter: 'The NEMA load class of the tray and the weight of the cables, or the list of cables.',
    get: 'The longest support spacing that the tray can take at this load.',
    means: 'The span is never more than the rated span of the class, even when the tray is lightly loaded. Snow, ice and other loads count when you enter them. Wind, a person’s weight and the tray’s own weight are not in it.'
  },
  'seismicBracing.html': {
    enter: 'SDS and SD1 for the site, the risk category, the importance factor, the tray height, the roof height and the weight of the tray with its cables.',
    get: 'The seismic design category, the force along the tray in each direction and the largest brace spacing.',
    means: 'Multiply the force along the tray by the brace spacing to get the load on one brace, then choose the brace for that load. Its anchor in concrete or masonry needs twice as much. Choose the edition of ASCE 7 that your code names.'
  },
  'cableFaultBracing.html': {
    enter: 'Fault current and X/R from Short Circuit, how the cables lie, the distance between cleats and, if you have one, the cleat’s rating. A cable of the project fills them in.',
    get: 'The strength a cleat needs with its safety factor, a pass or a fail against its rating, and how far apart it may stand. Or the same for every cable of the project.',
    means: 'The cleat’s rated strength must be at least the strength shown. If it is not, put the cleats closer together or choose a stronger one: the force grows with the square of the current.'
  },
  'trayhardwarebom.html': {
    enter: 'The load class, the support spacing and the length of a straight section. The trays, their covers and their cable weights come from the project, or type the length, width and fittings of a run here.',
    get: 'Sections, covers, fittings and supports with quantities, and a plan that shows where each one goes. A product from the catalog puts its part number and price on the line.',
    means: 'This is a count to order from, not a check. Add your own allowance for waste and field changes. The answer names the trays that were left out and those with no cover or cable weight entered.'
  },
  'clashdetect.html': {
    enter: 'The smallest clearance that you accept. The trays come from the Raceway Schedule with their start and end points, or type two trays here.',
    get: 'The trays from above and from the side with a number at each place that is too close, and a table with the distance and the X, Y and Z.',
    means: 'A hard clash is two trays in the same space. Too close is a pair nearer than your limit. Only trays are compared, not steel, pipe or ducts.'
  },
  'designrulechecker.html': {
    enter: 'Nothing new: it reads the Cable Schedule, the Raceway Schedule and the routes. Set the fill limit and the checks to skip.',
    get: 'A list of findings with the rule, the item and what to change.',
    means: 'Red must be resolved, amber needs a decision and grey was not checked because data is missing. A short list with many grey lines is not a pass.'
  },
  'designcoach.html': {
    enter: 'Nothing new: it reads the results of the studies you have run. Run the main studies first.',
    get: 'Recommendations across all studies, the most serious first, each with a link to the page where it is fixed.',
    means: 'Look first at which studies it is based on: one that is left out or not run gives no advice. A finding that you accept or dismiss comes back when it gets worse.'
  },
  'spoolsheets.html': {
    enter: 'Trays with coordinates in the Raceway Schedule, or one run typed here. Then the section length, the support spacing, the size of a group and the shipping and handling limits.',
    get: 'Spools of tray to build in the shop, each with its cuts, hardware, weight and cables.',
    means: 'A spool that is over the shipping length or the handling weight has to be split, and the page can split long runs for you. The groups come from position only, so check access and field welds yourself.'
  },
  'windload.html': {
    enter: 'Basic wind speed from the ASCE 7 Hazard Tool, the exposure category, the height of the tray above grade, the height of its side and the support span.',
    get: 'Design wind pressure and the side force per foot and on each support.',
    means: 'The side force is what the support and its bracing must resist. Speed counts most, because the force grows with its square. A higher tray, a higher side and a longer span raise it too.'
  },
  'structuralcombinations.html': {
    enter: 'Tray and cable weight, wind and seismic data for the site, the geometry, and the capacity of the support if you know it.',
    get: 'Vertical and lateral load for each ASCE 7 combination, LRFD or ASD, with the one that governs marked.',
    means: 'Compare LRFD results with a design strength and ASD results with an allowable load. Different combinations can govern vertically and sideways.'
  },
  'optimalRoute.html': {
    enter: 'Trays, conduits and ductbanks with coordinates, and cables with a start and an end point. All of them can come from the project.',
    get: 'The path of each cable, its length, the raceways it uses and how full they become, in a table and in 3D.',
    means: 'Failed means that no raceway with room and the right cable group reaches the end. A field length is the part outside any raceway: add a raceway if it is long.',
    open: false
  },
  'pullcards.html': {
    enter: 'For one pull: each straight run and bend, the cable’s weight and the cable maker’s limits, typed on the page. For a project: the routes from Optimal Route.',
    get: 'The tension along the pull against its limit, the better end to pull from, and for a project a card for each pull.',
    means: 'There is no pass until the cable maker’s limits for tension and sidewall pressure are entered. Over a limit, add a pull point or use fewer or larger bends.'
  },
  'procurementschedule.html': {
    enter: 'Where the lengths come from: the routes, the Cable Schedule, or cuts typed here. Then the trim allowance and the reel sizes that your supplier offers.',
    get: 'Length to order for each cable specification, the reels, the cuts on each reel and what is left over.',
    means: 'A lot left over means that another reel size may cost less. A cable without a length is not in the order. Lengths from the schedule are an estimate.'
  },
  'costestimate.html': {
    enter: 'Quantities typed or pasted on the page, or the schedules and routes of the project. Then the contingency and, if you have them, your own prices.',
    get: 'The total first, what it is made of, what has no price, and every line with material and labor.',
    means: 'It is a rough estimate to plan with, not a bid. The built-in prices are from 2024: import your own before you share the total.'
  },
  'submittal.html': {
    enter: 'Project name, number, client, engineer, date and code edition, and the sections to include.',
    get: 'A package of schedules, study answers and tray fill with a cover, a compliance statement and a signature block, to print or export. Above it, a list of what is blank or fails.',
    means: 'Send it when the list above it is clear. Study results that are out of date are withheld, and a subject nobody checked says so.'
  },
  'projectreport.html': {
    enter: 'Cover data, the revision table and the sections you want. A preset ticks the usual ones.',
    get: 'One calculation book with schedules and study results, as PDF, Excel, HTML or JSON.',
    means: 'A section marked out of date holds a result from before the last change: rerun that study and generate the preview again.'
  },
  'productconfig.html': {
    enter: 'Cable weight, support span, cable area, the environment and the kind of cable. In a project, a tray of the Raceway Schedule fills in the first ones.',
    get: 'A tray type, NEMA load class, width, depth, material and finish, how much of the load and the area is used, and the text for a specification.',
    means: 'It is a specification to start from. Confirm it against a maker’s catalog, since classes and sizes in stock differ.'
  },
  'intlCableSize.html': {
    enter: 'The standard, how the cable is installed, conductor, insulation, design current, ambient temperature and number of grouped circuits.',
    get: 'The smallest size that carries the current, or a check of the size you give, beside the sizes next to it.',
    means: 'What the cable carries after the temperature and grouping factors must be at least the design current. Voltage drop, fault rating and the protective device are separate checks.'
  },
  'iec60287.html': {
    enter: 'Conductor size, insulation, sheath and armor, how it is installed, burial depth, soil resistivity and ambient temperature. Add the load current to compare.',
    get: 'The steady current that brings the conductor to its limit, with the losses and each thermal resistance.',
    means: 'The load current must stay below the rating. In the ground, soil resistivity changes the answer most, so use a measured or a dry-season value.'
  },
  'cablethermalenv.html': {
    enter: 'One cable and its load, the air and soil conditions, and the installations to compare: tray, conduit, duct bank or direct burial.',
    get: 'What the cable can carry in each installation against the load, the steps that reduce it, and the conductor temperature through a day.',
    means: 'Choose the installation you plan and the answer is about that one. When it is too small, work on the step that takes the most off.'
  },
  'directburial.html': {
    enter: 'Current per circuit, soil resistivity and temperature, cover, and the conductor sizes and spacings to try.',
    get: 'What to lay: conductor size, circuits and the distance between them, with the trench drawn to scale and the cost per foot.',
    means: 'The marked option is the cheapest one that carries the current in the hottest position. A higher soil resistivity reduces the number of circuits quickly.'
  },
  'tcc.html': {
    enter: 'Pick devices from the One-Line or the library, set their trips, pick the cable or transformer to protect, and enter the fault current. In a project the fault current comes from Short Circuit.',
    get: 'Their time-current curves on one chart, and at your fault current the time each device takes and the gap to the next one.',
    means: 'The device nearest the load should trip first, with a gap to the next one up. Where the curves touch, both may open. Move the fault line along the chart to check other currents.',
    open: false
  },
  'harmonics.html': {
    enter: 'For one load: voltage, fault level, current and the kind of drive. For a project: give loads a harmonic spectrum on the One-Line, and enter the maximum demand current here.',
    get: 'Voltage distortion against the IEEE 519 limit, in total and for each order, at one bus or at every bus of the drawing.',
    means: 'IEEE 519 limits apply at the supply point, not at each machine. If a bus is over its limit, start with its strongest order.'
  },
  'capacitorbank.html': {
    enter: 'Real power, present and target power factor, voltage, and the short-circuit MVA at the bus. Tick the harmonic orders that are present.',
    get: 'The kvar needed, a standard bank size and the order at which the bank resonates with the source.',
    means: 'Danger means that resonance is within 0.5 of an order that is present: use a detuned reactor. Too large a bank gives a leading power factor at light load.'
  },
  'frequencyscan.html': {
    enter: 'Source strength and X/R at the bus, each capacitor bank, filter and series cable, and the harmonic orders that the loads make.',
    get: 'Impedance against harmonic order, with each resonance named and its distance from the nearest order that is present.',
    means: 'A resonance within 0.5 of an order that your loads make raises the voltage distortion. Move it with a detuned reactor or a different bank size.'
  },
  'voltageflicker.html': {
    enter: 'Short-circuit strength at the point of common coupling, and each load step with its size and how often it repeats.',
    get: 'Short-term flicker (Pst) for the steps together, long-term flicker (Plt), and each step on the flicker curve.',
    means: 'Up to 0.8 is comfortable, up to 1.0 is marginal, and above 1.0 people will see the light flicker. Smaller or rarer steps lower it.'
  },
  'busdust.html': {
    enter: 'Load current and power factor, run length, conductor, voltage, orientation, ambient temperature, stacked runs, and the fault current with the support span if you know them.',
    get: 'The standard busway rating to order, the voltage drop and the longest support span at the fault current.',
    means: 'The rating after all reductions must be at least the load current. The span check protects the bars from the fault forces: put supports closer if it fails.'
  },
  'sustainability.html': {
    enter: 'The grid region or your own factor, the project life and the losses. Cables, trays and conduits come from the schedules, or type a few items here.',
    get: 'The carbon in the materials and in the losses over the project life, split by kind, beside another design if you want one.',
    means: 'The largest part of the bar is the part worth working on. Rows without a length or size are listed and not counted, and neither is equipment, so the total is a lower bound.'
  },
  'battery.html': {
    enter: 'Average and peak load, runtime, chemistry, temperature and margins. For a real cell selection, add the duty cycle and the maker’s discharge table.',
    get: 'Bank size in kWh, UPS size in kVA, runtime at other loads and a rack layout.',
    means: 'The quick method is for budget and floor space, and for a runtime of an hour or more. Order from the duty cycle method with the maker’s data, and remember that the bank must still do its job at the end of its life.'
  },
  'generatorsizing.html': {
    enter: 'Loads with demand factors, altitude, ambient temperature, the largest motor and how it starts, and the fuel tank.',
    get: 'The smallest standard set after site derating, the voltage dip and engine power when the motor starts, and the runtime.',
    means: 'The running load, the voltage dip or the engine power during the motor start can set the size. If the dip is over your limit, use a softer start or a larger alternator.'
  },
  'ibr.html': {
    enter: 'PV array or battery ratings with irradiance, temperature or state of charge, and the inverter’s rating and current limit.',
    get: 'AC output, charge or discharge power, fault current from the inverter and its reactive power at a given voltage.',
    means: 'An inverter gives only about its rated current into a fault, so overcurrent devices may not see it. Each part of the page can be run on its own.'
  },
  'derinterconnect.html': {
    enter: 'Rating of the resource, strength and voltage at the connection point, existing fault duty, trip settings and harmonic currents.',
    get: 'Six checks against IEEE 1547 and ANSI C84.1, the failed ones first and then those nearest to their limit.',
    means: 'This is a screening. One failed check usually leads the utility to ask for a detailed study, and a pass here does not replace its own review.'
  },
  'motorStart.html': {
    enter: 'The largest voltage dip and the longest start you accept, then for each motor its size, locked-rotor current, inertia, load torque and starter.',
    get: 'The voltage dip and the time to reach speed of each motor, worst first, each against what you accept.',
    means: 'Too deep a dip can drop out contactors and dim lights. Too long a start can trip or overheat the motor. A softer starter lowers the dip but also the torque.'
  },
  'loadFlow.html': {
    enter: 'The network from the One-Line, or a small one typed here. The base MVA and the kind of system have starting values.',
    get: 'Voltage at each bus, and power, current and voltage drop in each branch, worst first, with a picture of the network.',
    means: 'Look for buses below 0.95 or above 1.05 per unit and for branches above their rating. A bus shown as de-energized has no closed path to a source.'
  },
  'quasidynamic.html': {
    enter: 'The network from the One-Line, or a small one typed here, and a load profile. Pick a built-in one or paste your own as CSV.',
    get: 'The lowest and highest voltage through the period against the limits, a map of the year by hour, and the energy lost.',
    means: 'Low voltage shows at the peak and high voltage at the lightest load, often with solar. All loads move together, so one unusual feeder is not seen.'
  },
  'optimalpowerflow.html': {
    enter: 'The smallest and largest output of each generator and what its fuel costs, then the demand and the losses. In a project the outputs and the load come from the One-Line.',
    get: 'The output of each generator at the lowest total fuel cost, the demand against what they can give, and the cost of one more MW.',
    means: 'A generator at its maximum has no reserve left. Only cost and output limits are looked at, not cables, voltage or start-up.'
  },
  'probabilisticloadflow.html': {
    enter: 'The network from the One-Line, or a small one typed here, how much load and generation vary, and the number of runs.',
    get: 'How many of the runs have a bus outside 0.95 to 1.05 per unit, with the spread of the voltages.',
    means: 'Read it as risk: 5 percent is about one hour in twenty at the conditions you described. Do more runs if the answer moves when you change the seed.'
  },
  'sagtension.html': {
    enter: 'The conductor, the spans in the section, the NESC loading district and the design tension as a percentage of strength. The height of the attachments and the clearance needed are optional.',
    get: 'The largest sag, the clearance to ground, the tension under ice, wind and heat, and how the bare conductor hangs at each temperature after that load.',
    means: 'Hold the sag after creep against the ground, and the largest tension against the structures. Incomplete: creep could bring the line too low. Don’t string new conductor to these sags: take initial sag from the maker’s table or a SAG10 run.'
  },
  'substationlayout.html': {
    enter: 'The equipment, its type and its voltage, typed in or from the One-Line.',
    get: 'How much land the yard needs, and a plan to scale with every item, its clearance, the fence and the outline of the ground grid.',
    means: 'Use it for a first idea of the land, and open its outline in the Ground Grid study. It has no phase spacing, road access or oil containment, so it is not a general arrangement.'
  },
  'voltagestability.html': {
    enter: 'Buses with load and generation, and branches with resistance and reactance. In a project they come from the One-Line. Then how far to raise the load and the lowest voltage you accept.',
    get: 'Bus voltage against load with your limit on it, and voltage against reactive power at one bus.',
    means: 'The distance from today’s load to your voltage limit is the room to grow. The last solved point is where the calculation stops, not proof of a voltage collapse.'
  },
  'shortCircuit.html': {
    enter: 'For one place: the supply, the transformer and the cable, typed on the page. For a project: a One-Line, then the scope and the method.',
    get: 'The fault current at each place, the rating the equipment needs, and which part of the path sets the current.',
    means: 'Every device needs an interrupting rating above the fault current where it stands. Without a rating the page can’t say pass. Rows with weak input quality rest on assumed values.'
  },
  'iec60909.html': {
    enter: 'For one place: the supply, the transformer and the cable, typed on the page. For a project: the One-Line, maximum or minimum fault, voltage tolerance, duration and frequency.',
    get: 'The initial, peak, breaking and thermal current at each bus, the current over time, and what each one is compared with.',
    means: 'Use the maximum fault for equipment ratings, and the minimum fault to check that protection operates. The edition used is IEC 60909-0:2016.'
  },
  'arcFlash.html': {
    enter: 'For one place: the fault current, the gap, the enclosure, the working distance and the clearing time, typed on the page. For a project: the One-Line with its supply, transformers, cables and devices with settings. Arc Flash works out the fault currents itself.',
    get: 'The energy at the worker, the arc flash boundary, the arc rating the clothing needs, how the energy grows with the clearing time, and a draft label.',
    means: 'The clearing time drives the energy, so check where it came from. A label is a draft until its data is complete and an engineer has approved it.',
    open: false
  },
  'dcshortcircuit.html': {
    enter: 'Battery cells and internal resistance, cable and bus resistance, inductance, the protective devices and the arc data.',
    get: 'The DC fault current and how fast it rises, the arc flash energy and a check of each device.',
    means: 'The device needs a DC interrupting rating above the fault current at this voltage. A rating for AC does not count.'
  },
  'differentialprotection.html': {
    enter: 'The kind of zone, both CT ratios, the voltages of a transformer and the relay settings. Then the case to test and its currents.',
    get: 'The relay’s curve with your test point on it, the tap that fits, and whether the relay does the right thing in that case.',
    means: 'A relay must stay quiet for load, an outside fault and inrush, and trip for an inside fault. Test all four before you use the settings.'
  },
  'equipmentevaluation.html': {
    enter: 'Interrupting and withstand ratings on the One-Line, and a current Short Circuit result. For one breaker, open “Check one item” and type them.',
    get: 'How much of each rating is used, the failed ones first, and a list of what could not be checked.',
    means: 'Above 100 percent the equipment is not rated for its place. A check that needs a value is not a pass.'
  },
  'bessHazard.html': {
    enter: 'Capacity, chemistry and arrangement of the batteries, the maker\'s UL 9540A test result, the room, the vent, and what stands nearby with its distance.',
    get: 'Distances that need review, how a cell failure spread in the maker\'s test and a first vent area.',
    means: 'These are triggers for review and not code clearances. The UL 9540A test report and the adopted fire code decide.'
  },
  'hazareaclassification.html': {
    enter: 'The classified areas with class, zone or division, group and T-class, and the equipment with its protection type and T-rating.',
    get: 'A plan of the areas and a check of each item against the area it stands in.',
    means: 'Fail means that the item may not be installed there. Incomplete or a warning means that data is missing, so ask for the certificate.'
  },
  'insulationcoordination.html': {
    enter: 'System voltage, altitude, earthing, the arrester’s residual voltages and the expected overvoltages.',
    get: 'The standard insulation level (BIL, and SIL where it applies) and the protective margin of the arrester.',
    means: 'The lightning margin should be 20 percent or more. If it is lower, choose an arrester with a lower residual voltage or move it closer to the equipment.'
  },
  'lighting.html': {
    enter: 'Room size, mounting height, reflectances, number of luminaires, lumens and the light loss factor. Add the IES file of the luminaire if you have it, and which way its 0° plane points.',
    get: 'Average light on the floor, a map of the light, and the darkest point. Without an IES file the darkest point is an estimate.',
    means: 'NFPA 101 asks for an average of 1 fc and at least 0.1 fc at any point when the lights start on emergency power. An estimate is never a pass.'
  },
  'groundgrid.html': {
    enter: 'Soil resistivity from a Wenner test, the size of the grid, its conductors and rods, and the surface rock. Pick the place of the earth fault to take its current and clearing time from the project, or type them.',
    get: 'Touch and step voltage against their limits, the rise of the whole grid, and a map with the voltage in colors.',
    means: 'Touch and step voltage must both be below the limit. If touch voltage fails, put conductors closer together or add rods at the edge. Crushed rock raises the limit.'
  },
  'lightningprotection.html': {
    enter: 'Flash density for the site, the size and use of the structure, and the air terminals or mast. The surge arrester is optional.',
    get: 'How often lightning strikes against what you accept, the protection level, what the terminals cover and a list of parts.',
    means: 'The layout can pass while the risk target is not met. Then add bonding and surge protection. An area outside the coverage can be hit, so move or add terminals there.'
  },
  'cathodicprotection.html': {
    enter: 'Soil resistivity and pH, the pipe or tank surface, the coating, the design life and the kind of anodes.',
    get: 'The current that is needed, whether the anodes last long enough, and where along the pipe the protection falls short.',
    means: 'Enough anode in total does not mean enough everywhere, so look at the stretches that fall short. Only potentials measured in the field show that the structure is protected.'
  },
  'dissimilarmetals.html': {
    enter: 'The two metals, the environment, how often the joint is wet, both exposed areas and how well they are isolated.',
    get: 'Which metal corrodes first, how long the allowance lasts by estimate, and how much each kind of isolation adds.',
    means: 'A small anode beside a large cathode is the worst case. The risk ranks one joint against another and does not predict a corrosion rate.'
  },
  'autosize.html': {
    enter: 'Load current or kW, voltage, temperatures and conductors in the raceway. Or motor hp, or transformer kVA.',
    get: 'Conductor size, breaker or fuse rating and, for a transformer, its standard size, with the NEC rule for each.',
    means: 'These are the smallest sizes that meet the rules listed. Voltage drop and fault rating are not in them, so check long runs in Voltage Drop.'
  },
  'heattracesizing.html': {
    enter: 'Pipe size, insulation, lowest ambient temperature, wind, the temperature to maintain, supply voltage and circuit length. For self-regulating cable on a pipe above 50 °F (10 °C), also its rating and its output at that temperature.',
    get: 'The heat trace to use with its watts and amps, the heat lost against the heat installed, and a bill of materials.',
    means: 'The heat installed must be at least the heat lost with your margin. If the circuit is too long for its limit, split it. A branch can be sent to the Load List.'
  },
  'reliability.html': {
    enter: 'The hours between failures and the hours to repair of each item on the One-Line, one by one or by type. Or type a short supply here. No values are filled in for you.',
    get: 'How many hours a year each load is without power, and which failures cause most of them.',
    means: 'The longest bar is where a second path or a quicker repair helps most. The figures are only as good as the failure data, so record where it is from.'
  },
  'emf.html': {
    enter: 'Phase current, number of cable sets, tray width, cable diameter, and where the field is measured. In a project, pick a tray or a cable to fill them.',
    get: 'The magnetic field at that point against both limits, and a curve of the field against distance.',
    means: 'The ICNIRP 2010 reference levels are 200 µT for the public and 1000 µT at work. A trefoil arrangement or more distance lowers the field.'
  },
  'transientstability.html': {
    enter: 'Inertia, turbine power, the clearing time, and the most power that reaches the grid before, during and after the fault. If you know the reactances instead, enter those and the three limits follow.',
    get: 'Power against rotor angle as you type, then the swing in time, the largest angle and the longest clearing time that stays stable.',
    means: 'The generator stays in step when the area where it slows down can cover the area where it speeds up. Keep the real clearing time, with breaker time, well below the critical one. The model is one machine on a strong grid.'
  },
  'contingency.html': {
    enter: 'The network from the One-Line, or a small one typed here, the voltage range you accept and the loading that counts as an overload.',
    get: 'One load flow for each branch taken out, as a grid of what happens to each load, worst outage first.',
    means: 'A cell marked as lost, low or overloaded shows what the system can’t do without. An outage that has no solution needs a closer look. It is not a pass.'
  },
  'voltagedropstudy.html': {
    enter: 'Cables with a size, length, current and voltage, typed or pasted on the page or taken from the Cable Schedule. A project’s current can also come from Load Flow or the Load List.',
    get: 'The drop in each cable and along each path from the source, with a larger size where one helps.',
    means: 'The NEC recommends no more than 3 percent for a feeder or a branch and 5 percent together. Warn starts at 80 percent of that. Not checked means that a value is missing.'
  },
  'custom-components.html': {
    enter: 'A name, the kind of component, its symbol, where it connects and its default properties.',
    get: 'A new item in the One-Line palette.',
    means: 'It is saved in this browser. Studies treat it as the type you choose, so choose the type that behaves like it.'
  },
  'library.html': {
    enter: 'The components, categories and icons of the One-Line palette. Search the protective devices by maker or type.',
    get: 'Defaults for new components, and a list of the curves on file with how well each is supported.',
    means: 'Source verified means that a curve was compared with published data. An engineer still confirms it before settings are issued.',
    open: false
  },
  'trustcenter.html': {
    enter: 'Nothing. Run the benchmarks.',
    get: 'Known problems solved by the app’s calculations, each with the expected and the calculated value.',
    means: 'A pass shows that the arithmetic is right for that case. It does not check your inputs or prove that a design meets a code.'
  },
  'cybercompliance.html': {
    enter: 'Each networked device with its class, zone, firmware, protocols, remote access and the evidence you hold.',
    get: 'A table of your devices against the NERC CIP and IEC 62443 rules, with what is recorded and what is missing.',
    means: 'It finds gaps in evidence. The asset owner decides which rules apply and accepts the evidence.'
  },
  'fieldview.html': {
    enter: 'Scan the QR code on a pull card or a label, or type part of a tag to find the cable or tray. The project has to be open in this browser.',
    get: 'The data of that one item, sized for a phone, with room to record what you find.',
    means: 'It shows the project as it is in this browser. Compare it with what is installed and record any difference.',
    open: false
  },
  'samplegallery.html': {
    enter: 'Nothing. Choose a sample project.',
    get: 'A complete project opened in the workspace, with a checklist of pages to visit.',
    means: 'The values show how the tools work together and are not a design to copy. Save your own project first, because the sample takes its place.'
  },
  'validation.html': {
    enter: 'Nothing. Use the headings to find a study.',
    get: 'The standard and edition behind each study, its test cases and its limits.',
    means: 'Cite the edition listed here with a result. If your project has adopted another edition, check the difference by hand.'
  },
  'help.html': {
    enter: 'Nothing. Find a tool by name, or press Site Help on any page.',
    get: 'The project steps, keyboard shortcuts and three lines on every page.',
    means: 'Each page works on its own. A project only saves you typing the same data again.',
    open: false
  },
  'account.html': {
    enter: 'Your name and email, or your present and new password.',
    get: 'An updated profile and a list of the devices where you are signed in.',
    means: 'If you see a device you do not know, sign out all sessions and change the password.',
    open: false
  },
  'admin.html': {
    enter: 'Sign in with an administrator account. Then filter the audit log or change the role of a user.',
    get: 'Users and their roles, requests to delete an account and the audit log.',
    means: 'A role decides what a user may change. Every change made here is written to the log.',
    open: false
  }
});

/** The three lines in the order and with the headings used everywhere. */
export const PAGE_HELP_LINES = Object.freeze([
  ['enter', 'What to enter'],
  ['get', 'What you get'],
  ['means', 'What it means']
]);
