"""Starter lessons (real, valid scripts) used by "New project" and the template gallery."""
from __future__ import annotations

import copy

from .normalize import validate

# --------------------------------------------------------------------------- tiny builders


def W(id, x, y, content=None, *, segs=None, say=None, color=None, size=None, **kw):
    """Handwritten line. ``segs`` = [(text, colour|None), ...]."""
    ev = {"id": id, "type": "write", "position": {"x": x, "y": y}}
    if segs:
        ev["segments"] = [{"text": t, **({"color": c} if c else {})} for t, c in segs]
    else:
        ev["content"] = content
    if color:
        ev["color"] = color
    if size:
        ev["fontSize"] = size
    if say:
        ev["narration"] = say
    ev.update(kw)
    return ev


def T(id, x, y, content, *, say=None, color=None, size=48, **kw):
    ev = {"id": id, "type": "text", "position": {"x": x, "y": y}, "content": content, "fontSize": size}
    if color:
        ev["color"] = color
    if say:
        ev["narration"] = say
    ev.update(kw)
    return ev


def EQ(id, x, y, latex=None, *, parts=None, say=None, color=None, size=64, **kw):
    ev = {"id": id, "type": "equation", "position": {"x": x, "y": y}, "fontSize": size}
    if parts:
        ev["parts"] = [{"latex": t, **({"color": c} if c else {})} for t, c in parts]
    else:
        ev["latex"] = latex
    if color:
        ev["color"] = color
    if say:
        ev["narration"] = say
    ev.update(kw)
    return ev


def SAY(id, text, **kw):
    return {"id": id, "type": "narration", "narration": text, **kw}


def CLEAR(id, say=None):
    ev = {"id": id, "type": "transition", "style": "clear"}
    if say:
        ev["narration"] = say
    return ev


# --------------------------------------------------------------------------- (a) linear equation

LINEAR = {
    "title": "Solving 2x + 4 = 6",
    "topic": "Algebra: one-step and two-step linear equations",
    "description": "A beginner-friendly, step-by-step solution of 2x + 4 = 6 with a check at the end.",
    "scenes": [
        {
            "id": "intro",
            "title": "The problem",
            "events": [
                T("lin_title", 160, 70, "Solving a Linear Equation", color="yellow", size=64, bold=True,
                  say="Hi everyone! Today we are going to solve a linear equation together, one small step at a time."),
                {"id": "lin_title_ul", "type": "underline", "target": "lin_title", "color": "yellow"},
                W("lin_eq", 160, 260, segs=[("2x", "blue"), (" + 4", None), (" = ", None), ("6", None)], size=96,
                  say="Here is our equation: two x plus four equals six."),
                W("lin_goal", 160, 440, "Goal: find the value of x", color="blue",
                  say="Our goal is to find the number that x stands for. In other words, we want x all by itself on one side."),
                W("lin_rule", 160, 570, "Rule: do the same thing to BOTH sides", color="purple",
                  say="There is one rule we always follow: whatever we do to one side of the equation, we must also do to the other side. That keeps it balanced, like a scale."),
                {"id": "lin_rule_circle", "type": "circle", "target": "lin_rule", "color": "purple",
                 "narration": "Keep this rule in mind, because every step we take today uses it."},
            ],
        },
        {
            "id": "undo_plus",
            "title": "Step 1: Undo the + 4",
            "events": [
                W("s1_eq", 160, 140, segs=[("2x", "blue"), (" + 4", "yellow"), (" = 6", None)],
                  say="Let's write the equation again."),
                {"id": "s1_hl", "type": "highlight", "target": "s1_eq#1", "color": "yellow",
                 "narration": "Look at this plus four. It is stuck to the two x, and it is in our way."},
                W("s1_why", 1000, 150, "Why? To get x alone", color="blue", size=56,
                  say="Why do we want to remove it? Because we want x alone, and the opposite of adding four is subtracting four."),
                W("s1_sub", 160, 260, segs=[("2x + 4", None), (" - 4", "red"), (" = 6", None), (" - 4", "red")],
                  say="So we subtract four from the left side... and, following our rule, we also subtract four from the right side."),
                {"id": "s1_circle", "type": "circle", "target": "s1_sub#1", "color": "red",
                 "narration": "On the left, plus four and minus four cancel each other out. Four minus four is zero."},
                W("s1_res", 160, 380, segs=[("2x", "blue"), (" = ", None), ("2", "yellow")],
                  say="On the right, six minus four is two. So now we have two x equals two."),
                {"id": "s1_erase_why", "type": "erase", "targets": ["s1_why"],
                 "narration": "We don't need that reminder any more, so let's erase it."},
                W("s1_note", 1000, 390, "the + 4 is gone!", color="green", size=56,
                  say="Notice that the plus four is completely gone. We are one step closer."),
            ],
        },
        {
            "id": "divide",
            "title": "Step 2: Divide by 2",
            "events": [
                W("s2_eq", 160, 140, segs=[("2x", "blue"), (" = 2", None)],
                  say="Now we have two x equals two."),
                {"id": "s2_hl", "type": "highlight", "target": "s2_eq#0", "color": "blue",
                 "narration": "Two x means two times x. The opposite of multiplying by two is dividing by two."},
                EQ("s2_div", 160, 260, parts=[(r"\frac{2x}{2}", "blue"), ("=", None), (r"\frac{2}{2}", "yellow")],
                   say="So we divide the left side by two, and we divide the right side by two as well."),
                W("s2_why", 900, 290, "2 / 2 = 1", color="blue", size=56,
                  say="Two divided by two is one, on both sides."),
                W("s2_ans", 160, 470, segs=[("x", "green"), (" = ", "green"), ("1", "green")], size=96,
                  say="And that leaves us with x equals one."),
                {"id": "s2_box", "type": "circle", "target": "s2_ans", "color": "green",
                 "narration": "Let's circle our answer: x equals one."},
            ],
        },
        {
            "id": "check",
            "title": "Check the answer",
            "events": [
                W("c_head", 160, 120, "Check: put x = 1 back in", color="purple",
                  say="A good habit is to always check the answer. We put x equals one back into the original equation."),
                W("c1", 160, 250, segs=[("2", None), ("(1)", "green"), (" + 4 = 6", None)],
                  say="Two times one, plus four, should equal six."),
                W("c2", 160, 370, "2 + 4 = 6",
                  say="Two times one is two. So we have two plus four equals six."),
                W("c3", 160, 490, segs=[("6 = 6", "green"), ("  ✓", "green")],
                  say="Two plus four is six, and six equals six. It checks out!"),
                {"id": "c_ul", "type": "underline", "target": "c3", "color": "green", "style": "double"},
                CLEAR("c_clear", say="Let's clear the board and summarise what we did."),
                W("sum1", 160, 140, "1) Subtract 4 from both sides", color="yellow",
                  say="First, we subtracted four from both sides to undo the plus four."),
                W("sum2", 160, 260, "2) Divide both sides by 2", color="yellow",
                  say="Second, we divided both sides by two to undo the times two."),
                W("sum3", 160, 380, "3) Check: x = 1 works", color="green",
                  say="Finally, we checked our answer, and x equals one works. Great job!"),
            ],
        },
    ],
}

# --------------------------------------------------------------------------- (b) Newton's second law

NEWTON = {
    "title": "Newton's Second Law: F = ma",
    "topic": "Physics: force, mass and acceleration",
    "description": "What F = ma means, a worked example with a pushed box, and the graph of force against acceleration.",
    "scenes": [
        {
            "id": "idea",
            "title": "Force makes things accelerate",
            "events": [
                T("n_title", 160, 70, "Newton's Second Law", color="yellow", size=64, bold=True,
                  say="Today we're learning Newton's second law of motion, which connects force, mass and acceleration."),
                {"id": "n_box", "type": "rectangle", "position": {"x": 300, "y": 420}, "size": {"width": 260, "height": 200},
                 "color": "white", "narration": "Imagine a box sitting on a smooth floor."},
                W("n_mass", 365, 480, "5 kg", color="blue",
                  say="The box has a mass of five kilograms. Mass tells us how much stuff is in the object."),
                {"id": "n_floor", "type": "line", "from": {"x": 160, "y": 622}, "to": {"x": 1000, "y": 622}, "color": "gray",
                 "narration": "This line is the floor."},
                {"id": "n_force", "type": "arrow", "from": {"x": 570, "y": 520}, "to": {"x": 870, "y": 520},
                 "color": "yellow", "label": "F = 20 N", "labelColor": "yellow",
                 "narration": "Now we push it to the right with a force of twenty newtons. A force is a push or a pull, and we draw it as an arrow."},
                {"id": "n_acc", "type": "arrow", "from": {"x": 330, "y": 370}, "to": {"x": 560, "y": 370},
                 "color": "blue", "label": "a", "labelColor": "blue", "dashed": True,
                 "narration": "Because of the push, the box speeds up. That change in speed every second is called acceleration."},
                W("n_def", 1080, 300, "Acceleration =", color="purple", size=60,
                  say="Acceleration is how quickly the velocity changes."),
                W("n_def2", 1080, 400, "change in speed each second", color="purple", size=52,
                  say="It is measured in metres per second, per second."),
            ],
        },
        {
            "id": "law",
            "title": "The equation F = ma",
            "events": [
                EQ("n_eq", 160, 140, parts=[("F", "yellow"), ("=", None), ("m", "blue"), ("a", "blue")], size=96,
                   say="Newton's second law says: force equals mass times acceleration."),
                {"id": "n_eq_hl", "type": "highlight", "target": "n_eq#0", "color": "yellow",
                 "narration": "F is the net force, measured in newtons."},
                {"id": "n_eq_hl2", "type": "highlight", "target": "n_eq#2", "color": "blue",
                 "narration": "m is the mass in kilograms,"},
                {"id": "n_eq_hl3", "type": "highlight", "target": "n_eq#3", "color": "blue",
                 "narration": "and a is the acceleration in metres per second squared."},
                W("n_meaning", 160, 330, "Bigger force -> bigger acceleration", color="white",
                  say="So if you push harder, the object accelerates more."),
                W("n_meaning2", 160, 450, "Bigger mass -> smaller acceleration", color="white",
                  say="But if the object is heavier, the same push gives a smaller acceleration."),
                EQ("n_rearr", 160, 590, parts=[("a", "blue"), ("=", None), (r"\frac{F}{m}", "yellow")],
                   say="If we want the acceleration, we divide both sides by m. That gives a equals F over m."),
                W("n_why", 900, 610, "divide both sides by m", color="blue", size=52,
                  say="We divide by m because m is multiplying a, and division undoes multiplication."),
            ],
        },
        {
            "id": "example",
            "title": "Worked example",
            "events": [
                W("x_given", 160, 120, "Given:  F = 20 N,  m = 5 kg", color="yellow",
                  say="Let's go back to our box. We know the force is twenty newtons and the mass is five kilograms."),
                W("x_find", 160, 240, "Find:  a", color="blue",
                  say="We want to find the acceleration."),
                EQ("x_s1", 160, 360, r"a = \frac{F}{m}",
                   say="We start from a equals F over m."),
                EQ("x_s2", 160, 500, parts=[("a =", None), (r"\frac{20\,\text{N}}{5\,\text{kg}}", "yellow")],
                   say="Now we substitute: twenty newtons divided by five kilograms."),
                EQ("x_s3", 160, 660, parts=[("a =", "green"), (r"4\ \text{m/s}^2", "green")], size=80,
                   say="Twenty divided by five is four. So the acceleration is four metres per second squared."),
                {"id": "x_circle", "type": "circle", "target": "x_s3", "color": "green",
                 "narration": "That's our answer."},
                W("x_check", 1000, 680, "check: 5 x 4 = 20 N", color="green", size=56,
                  say="Quick check: five kilograms times four metres per second squared is twenty newtons. Correct!"),
            ],
        },
        {
            "id": "graph",
            "title": "Graph of F against a",
            "events": [
                W("g_head", 160, 100, "For m = 5 kg:  F = 5a", color="yellow",
                  say="Let's keep the mass fixed at five kilograms and see how force and acceleration are related."),
                {"id": "g_plot", "type": "graph", "kind": "cartesian", "position": {"x": 260, "y": 230},
                 "size": {"width": 900, "height": 700}, "xRange": [0, 6], "yRange": [0, 35], "gridStep": 1,
                 "xLabel": "a (m/s²)", "yLabel": "F (N)",
                 "functions": [{"expr": "5*x", "color": "yellow", "label": "F = 5a"}],
                 "points": [{"x": 4, "y": 20, "label": "(4, 20)", "color": "green"}],
                 "narration": "On this graph, acceleration goes along the bottom and force goes up the side. The line F equals five a is a straight line through the origin."},
                W("g_note1", 1240, 330, "straight line", color="blue", size=56,
                  say="A straight line through zero means force and acceleration are directly proportional."),
                W("g_note2", 1240, 450, "slope = mass", color="purple", size=56,
                  say="And the slope of this line is the mass, five kilograms."),
                W("g_note3", 1240, 570, "our box: (4, 20)", color="green", size=56,
                  say="Our worked example is the point four, twenty, right on the line."),
            ],
        },
    ],
}

# --------------------------------------------------------------------------- (c) chemical bonding

BONDING = {
    "title": "Covalent Bonds: H₂O and CO₂",
    "topic": "Chemistry: covalent bonding, single and double bonds",
    "description": "What a covalent bond is, the water molecule with two single bonds and carbon dioxide with two double bonds.",
    "scenes": [
        {
            "id": "what",
            "title": "What is a covalent bond?",
            "events": [
                T("b_title", 160, 70, "Covalent Bonding", color="yellow", size=64, bold=True,
                  say="In this lesson we'll learn how atoms join together by sharing electrons."),
                W("b_def1", 160, 220, "Covalent bond:", color="purple",
                  say="Here is our key definition. A covalent bond..."),
                W("b_def2", 160, 340, "two atoms SHARE a pair of electrons", color="purple",
                  say="...is when two atoms share a pair of electrons."),
                {"id": "b_def_ul", "type": "underline", "target": "b_def2", "color": "purple", "style": "wavy"},
                W("b_why", 160, 500, "Why? Each atom wants a full outer shell", color="blue",
                  say="Why do atoms share? Because by sharing, each atom can fill its outer shell, which makes it more stable."),
                W("b_single", 160, 640, "1 shared pair  = single bond  ( — )", color="white",
                  say="One shared pair of electrons is called a single bond, drawn as one line."),
                W("b_double", 160, 760, "2 shared pairs = double bond  ( = )", color="white",
                  say="Two shared pairs make a double bond, drawn as two lines."),
            ],
        },
        {
            "id": "water",
            "title": "Water: H₂O",
            "events": [
                W("w_head", 160, 100, segs=[("Water  ", None), ("H₂O", "yellow")],
                  say="Let's start with water. Its formula is H two O."),
                W("w_count", 160, 220, "2 hydrogen + 1 oxygen", color="blue",
                  say="That means two hydrogen atoms and one oxygen atom."),
                {"id": "w_mol", "type": "diagram", "kind": "molecule", "position": {"x": 900, "y": 560},
                 "fontSize": 56,
                 "nodes": [
                     {"id": "O", "label": "O", "x": 0, "y": 0, "shape": "atom", "color": "red"},
                     {"id": "H1", "label": "H", "x": -200, "y": 150, "shape": "atom", "color": "white"},
                     {"id": "H2", "label": "H", "x": 200, "y": 150, "shape": "atom", "color": "white"},
                 ],
                 "edges": [
                     {"from": "O", "to": "H1", "style": "single"},
                     {"from": "O", "to": "H2", "style": "single"},
                 ],
                 "narration": "Oxygen sits in the middle. Each hydrogen shares one pair of electrons with the oxygen, so we draw two single bonds."},
                W("w_shape", 160, 380, "bent shape (about 104.5°)", color="blue", size=56,
                  say="Notice the molecule is bent, not straight. The angle is about one hundred and four and a half degrees."),
                W("w_bonds", 160, 500, "2 single bonds", color="green",
                  say="So water has two single covalent bonds."),
                {"id": "w_circle", "type": "circle", "target": "w_bonds", "color": "green"},
            ],
        },
        {
            "id": "co2",
            "title": "Carbon dioxide: CO₂",
            "events": [
                W("c_head", 160, 100, segs=[("Carbon dioxide  ", None), ("CO₂", "yellow")],
                  say="Next, carbon dioxide, C O two."),
                W("c_count", 160, 220, "1 carbon + 2 oxygen", color="blue",
                  say="One carbon atom and two oxygen atoms."),
                {"id": "c_mol", "type": "diagram", "kind": "molecule", "position": {"x": 960, "y": 520},
                 "fontSize": 56,
                 "nodes": [
                     {"id": "O1", "label": "O", "x": -260, "y": 0, "shape": "atom", "color": "red"},
                     {"id": "C", "label": "C", "x": 0, "y": 0, "shape": "atom", "color": "gray"},
                     {"id": "O2", "label": "O", "x": 260, "y": 0, "shape": "atom", "color": "red"},
                 ],
                 "edges": [
                     {"from": "O1", "to": "C", "style": "double"},
                     {"from": "C", "to": "O2", "style": "double"},
                 ],
                 "narration": "Carbon is in the middle. It shares two pairs of electrons with each oxygen, so each connection is a double bond."},
                W("c_shape", 160, 700, "linear shape (180°)", color="blue", size=56,
                  say="This molecule is straight, or linear, with an angle of one hundred and eighty degrees."),
                W("c_bonds", 160, 820, "2 double bonds", color="green",
                  say="So carbon dioxide has two double bonds."),
                W("c_warn", 1000, 820, "not O-C-O single bonds!", color="red", size=56,
                  say="A common mistake is to draw single bonds here. That would leave the atoms without full outer shells."),
            ],
        },
        {
            "id": "summary",
            "title": "Summary",
            "events": [
                W("s_1", 160, 140, "Covalent bond = shared electron pair", color="purple",
                  say="Let's summarise. A covalent bond is a shared pair of electrons."),
                W("s_2", 160, 260, "H₂O: 2 single bonds, bent", color="yellow",
                  say="Water has two single bonds and a bent shape."),
                W("s_3", 160, 380, "CO₂: 2 double bonds, linear", color="yellow",
                  say="Carbon dioxide has two double bonds and a straight shape."),
                SAY("s_end", "Great work. Next time, try drawing ammonia, N H three, on your own!"),
            ],
        },
    ],
}

# --------------------------------------------------------------------------- (d) quadratic graph

QUADRATIC = {
    "title": "Graphing y = x² − 4",
    "topic": "Algebra: graphing quadratics, vertex and roots",
    "description": "Find the vertex and roots of y = x^2 - 4, sketch the parabola and show the roots on a number line.",
    "scenes": [
        {
            "id": "setup",
            "title": "The function",
            "events": [
                EQ("q_eq", 160, 100, parts=[("y", "blue"), ("=", None), ("x^2", "yellow"), ("- 4", "white")], size=88,
                   say="Today we'll graph the function y equals x squared minus four."),
                W("q_shape", 160, 270, "x² -> U-shaped curve (parabola)", color="purple",
                  say="Any function with x squared as its highest power makes a U shaped curve called a parabola."),
                {"id": "q_hl", "type": "highlight", "target": "q_eq#3", "color": "yellow",
                 "narration": "The minus four moves the whole U shape down by four units."},
                W("q_v1", 160, 420, "Vertex: smallest y when x = 0", color="blue",
                  say="The lowest point is called the vertex. x squared is never negative, so the smallest it can be is zero, when x is zero."),
                W("q_v2", 160, 540, segs=[("y = 0 - 4 = ", None), ("-4", "green")],
                  say="Then y is zero minus four, which is negative four."),
                W("q_v3", 160, 660, segs=[("Vertex ", None), ("(0, -4)", "green")],
                  say="So the vertex is at the point zero, negative four."),
                {"id": "q_v3_c", "type": "circle", "target": "q_v3#1", "color": "green"},
            ],
        },
        {
            "id": "roots",
            "title": "Finding the roots",
            "events": [
                W("r_def", 160, 100, "Roots: where y = 0", color="purple",
                  say="The roots are where the graph crosses the x axis, which is where y equals zero."),
                EQ("r1", 160, 230, "x^2 - 4 = 0",
                   say="So we set x squared minus four equal to zero."),
                EQ("r2", 160, 350, parts=[("x^2", None), ("=", None), ("4", "yellow")],
                   say="Add four to both sides, so x squared equals four."),
                W("r_why", 900, 360, "+4 on both sides", color="blue", size=52,
                  say="We add four to both sides to undo the minus four."),
                EQ("r3", 160, 470, parts=[("x", None), ("=", None), (r"\pm\sqrt{4}", "yellow")],
                   say="Now take the square root of both sides. Remember there are two answers: plus and minus."),
                W("r_warn", 900, 480, "don't forget the ± !", color="red", size=52,
                  say="Forgetting the negative root is a very common mistake."),
                EQ("r4", 160, 600, parts=[("x = -2", "green"), (r"\quad\text{or}\quad", None), ("x = 2", "green")], size=72,
                   say="So x equals negative two, or x equals two."),
                {"id": "r_nl", "type": "graph", "kind": "numberline", "position": {"x": 260, "y": 820},
                 "size": {"width": 1400, "height": 140}, "xRange": [-5, 5], "yRange": [-1, 1],
                 "points": [{"x": -2, "y": 0, "label": "-2", "color": "green"}, {"x": 2, "y": 0, "label": "2", "color": "green"}],
                 "narration": "On a number line, the two roots sit at negative two and two, the same distance from zero."},
            ],
        },
        {
            "id": "sketch",
            "title": "Sketch the parabola",
            "events": [
                {"id": "p_graph", "type": "graph", "kind": "cartesian", "position": {"x": 160, "y": 120},
                 "size": {"width": 1000, "height": 840}, "xRange": [-5, 5], "yRange": [-6, 8], "gridStep": 1,
                 "functions": [{"expr": "x^2 - 4", "color": "yellow", "label": "y = x² - 4"}],
                 "points": [
                     {"x": 0, "y": -4, "label": "vertex (0, -4)", "color": "green"},
                     {"x": -2, "y": 0, "label": "(-2, 0)", "color": "green"},
                     {"x": 2, "y": 0, "label": "(2, 0)", "color": "green"},
                 ],
                 "shade": [{"expr": "x^2 - 4", "expr2": "0", "from": -2, "to": 2, "color": "blue", "alpha": 0.25}],
                 "lines": [{"x": 0, "color": "purple", "dashed": True, "label": "axis of symmetry x = 0"}],
                 "duration": 3,
                 "narration": "Now we draw it. We plot the vertex and the two roots, then join them with a smooth U shaped curve."},
                W("p_n1", 1240, 220, "vertex (0, -4)", color="green", size=56,
                  say="The vertex is the lowest point."),
                W("p_n2", 1240, 340, "roots x = ±2", color="green", size=56,
                  say="The curve crosses the x axis at the two roots."),
                W("p_n3", 1240, 460, "shaded: y < 0", color="blue", size=56,
                  say="Between the roots the curve is below the x axis, so y is negative there. That's the shaded region."),
                W("p_n4", 1240, 580, "symmetric about x = 0", color="purple", size=56,
                  say="The dashed line is the axis of symmetry. The left half is a mirror image of the right half."),
                SAY("p_end", "And that's how to graph a quadratic: find the vertex, find the roots, and draw a smooth curve through them."),
            ],
        },
    ],
}

# --------------------------------------------------------------------------- (e) python for-loop

FORLOOP = {
    "title": "Python for-loops",
    "topic": "Programming: repeating code with for and range",
    "description": "How a Python for-loop repeats code, traced step by step with a flowchart.",
    "defaults": {"textFont": "Consolas"},
    "scenes": [
        {
            "id": "why",
            "title": "Why loops?",
            "events": [
                T("f_title", 160, 70, "Python: the for-loop", color="yellow", size=64, bold=True,
                  say="In this lesson we'll learn about the for loop in Python."),
                W("f_prob", 160, 220, "Problem: print 0, 1, 2", color="white",
                  say="Suppose we want to print the numbers zero, one and two."),
                T("f_bad1", 200, 360, "print(0)", font="Consolas", color="red", size=52,
                  say="We could write print three times..."),
                T("f_bad2", 200, 430, "print(1)", font="Consolas", color="red", size=52),
                T("f_bad3", 200, 500, "print(2)", font="Consolas", color="red", size=52),
                W("f_bad_note", 760, 420, "repetitive! what about 1000 numbers?", color="red", size=56,
                  say="...but that is repetitive. Imagine doing it for a thousand numbers!"),
                W("f_loop_def", 160, 660, "Loop: repeat code automatically", color="purple",
                  say="A loop is a way to repeat code automatically."),
            ],
        },
        {
            "id": "syntax",
            "title": "The syntax",
            "events": [
                T("f_code1", 200, 140, "for i in range(3):", font="Consolas", color="yellow", size=64, animation="typewriter",
                  say="Here is a for loop. Let's read it word by word."),
                T("f_code2", 280, 230, "print(i)", font="Consolas", color="white", size=64, animation="typewriter",
                  say="And this is the body of the loop, the code that gets repeated."),
                {"id": "f_hl_range", "type": "highlight", "box": {"x": 470, "y": 135, "width": 290, "height": 80}, "color": "blue",
                 "narration": "range of three produces the numbers zero, one, two. It starts at zero and stops before three."},
                W("f_n1", 1000, 140, "i = loop variable", color="blue", size=56,
                  say="i is the loop variable. Each time around the loop, it takes the next value."),
                W("f_n2", 1000, 250, "indent = inside loop", color="purple", size=56,
                  say="The body must be indented. That's how Python knows which lines belong to the loop."),
                W("f_n3", 1000, 360, "colon : is required", color="red", size=56,
                  say="And don't forget the colon at the end of the for line. Leaving it out is a syntax error."),
                {"id": "f_flow", "type": "diagram", "kind": "flowchart", "position": {"x": 200, "y": 470}, "fontSize": 36,
                 "nodes": [
                     {"id": "start", "label": "start", "x": 0, "y": 0, "shape": "ellipse", "width": 200, "height": 80},
                     {"id": "test", "label": "next i in range(3)?", "x": 300, "y": 0, "shape": "box", "width": 380, "height": 90, "color": "yellow"},
                     {"id": "body", "label": "print(i)", "x": 300, "y": 220, "shape": "box", "width": 260, "height": 90, "color": "blue"},
                     {"id": "end", "label": "end", "x": 750, "y": 0, "shape": "ellipse", "width": 180, "height": 80, "color": "green"},
                 ],
                 "edges": [
                     {"from": "start", "to": "test", "style": "arrow"},
                     {"from": "test", "to": "body", "style": "arrow", "label": "yes"},
                     {"from": "body", "to": "test", "style": "dashed", "label": "repeat"},
                     {"from": "test", "to": "end", "style": "arrow", "label": "no more"},
                 ],
                 "narration": "Here is the flow. Python asks: is there another value of i? If yes, it runs the body and goes back to ask again. When the values run out, the loop ends."},
            ],
        },
        {
            "id": "trace",
            "title": "Tracing the loop",
            "events": [
                W("t_head", 160, 100, "Trace: for i in range(3)", color="yellow",
                  say="Let's trace the loop by hand, one pass at a time."),
                W("t1", 160, 230, segs=[("i = 0", "blue"), ("  ->  prints ", None), ("0", "green")],
                  say="First pass: i is zero, so it prints zero."),
                W("t2", 160, 350, segs=[("i = 1", "blue"), ("  ->  prints ", None), ("1", "green")],
                  say="Second pass: i is one, so it prints one."),
                W("t3", 160, 470, segs=[("i = 2", "blue"), ("  ->  prints ", None), ("2", "green")],
                  say="Third pass: i is two, so it prints two."),
                W("t4", 160, 590, segs=[("no more values", "red"), ("  ->  loop ends", None)],
                  say="There are no more values in range of three, so the loop stops. Notice it never printed three."),
                T("t_out_label", 1150, 230, "Output:", color="purple", size=48),
                T("t_out", 1150, 300, "0\n1\n2", font="Consolas", color="green", size=56, animation="typewriter",
                  say="So the output is zero, one, two, each on its own line, exactly what we wanted with just two lines of code."),
                {"id": "t_circle", "type": "circle", "target": "t_out", "color": "green"},
            ],
        },
    ],
}

BLANK = {
    "title": "Untitled lesson",
    "scenes": [{"id": "scene_1", "title": "Scene 1", "events": []}],
}

TEMPLATES: dict[str, tuple[str, str, dict]] = {
    "blank": ("Blank lesson", "An empty board with one scene.", BLANK),
    "linear-equation": ("Solving 2x + 4 = 6", "Step-by-step algebra with coloured steps, highlights and a final check.", LINEAR),
    "newtons-second-law": ("Newton's second law", "A pushed box with force arrows, F = ma, a worked example and an F-a graph.", NEWTON),
    "chemical-bonding": ("Covalent bonding", "Water and carbon dioxide molecule diagrams with single and double bonds.", BONDING),
    "quadratic-graph": ("Graphing a quadratic", "Vertex, roots, shading, axis of symmetry and a number line for y = x^2 - 4.", QUADRATIC),
    "python-for-loop": ("Python for-loops", "Code lines, a flowchart and a step-by-step trace of a for-loop.", FORLOOP),
}


def list_templates() -> list[dict]:
    return [{"id": tid, "name": name, "description": desc} for tid, (name, desc, _) in TEMPLATES.items()]


def raw_template(template_id: str) -> dict:
    if template_id not in TEMPLATES:
        raise KeyError(template_id)
    return copy.deepcopy(TEMPLATES[template_id][2])


def get_template(template_id: str) -> dict:
    """Validated, retimed script dict for a template. Raises KeyError / ValueError."""
    report = validate(raw_template(template_id))
    if not report.ok:
        raise ValueError(f"template {template_id!r} is invalid: {report.errors}")
    return report.script
