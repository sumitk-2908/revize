"use client";

import { motion, useReducedMotion, type HTMLMotionProps } from "framer-motion";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

type MotionDivProps = HTMLMotionProps<"div">;

export function PageEnter({ children, ...props }: MotionDivProps) {
    const reduceMotion = useReducedMotion();

    return (
        <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.24, ease: EASE_OUT }}
            {...props}
        >
            {children}
        </motion.div>
    );
}

export function ScrollReveal({ children, ...props }: MotionDivProps) {
    const reduceMotion = useReducedMotion();

    return (
        <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 10 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: reduceMotion ? 0 : 0.32, ease: EASE_OUT }}
            {...props}
        >
            {children}
        </motion.div>
    );
}
