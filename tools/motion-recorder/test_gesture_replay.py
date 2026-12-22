import unittest
import numpy as np

from gesture_replay import predict


class GestureTests(unittest.TestCase):
    @staticmethod
    def samples(hz=100):
        t = np.arange(8 * hz) / hz
        return np.column_stack((t, np.zeros((len(t), 3))))

    def test_cardinal_directions_and_braking(self):
        for hz in (50, 100, 200):
            for axis, sign, action in [(1, 1, "right"), (1, -1, "left"),
                                       (2, 1, "up"), (2, -1, "down")]:
                a = self.samples(hz)
                a[5*hz:6*hz, axis] = sign * 0.2
                a[6*hz:7*hz, axis] = -sign * 0.4
                self.assertEqual(predict(a)[0], action)

    def test_early_motion_and_weak_diagonal(self):
        a = self.samples()
        a[360:400, 1] = -0.3
        a[400:450, 1:3] = -0.05
        a[600:650, 1] = 0.15
        self.assertEqual(predict(a)[0], "right")

    def test_noisy_lead_in(self):
        a = self.samples()
        a[:400, 1] = np.tile([-1, 1], 200)
        a[400:450, 1] = -0.2
        a[500:550, 2] = 1.0
        self.assertEqual(predict(a)[0], "up")

    def test_weak_setup_before_opposite_sweep(self):
        for hz in (50, 100, 200):
            for axis in (1, 2):
                for sign in (-1, 1):
                    a = self.samples(hz)
                    a[5*hz:5*hz+hz//2, axis] = -sign * 0.07
                    a[5*hz+hz//2:6*hz, axis] = sign * 0.18
                    expected = {1: ("left", "right"), 2: ("down", "up")}
                    self.assertEqual(predict(a)[0], expected[axis][int(sign > 0)])

    def test_keep_weak_push_without_clear_confirmation(self):
        a = self.samples()
        a[500:550, 2] = 0.08
        a[550:600, 1] = -0.095  # Less than 25% stronger
        self.assertEqual(predict(a)[0], "up")
        a[550:600, 1] = 0
        a[550:600, 2] = -0.11  # Brief crossing before the rolling mean falls
        a[600:610, 2] = 1.0
        self.assertEqual(predict(a)[0], "up")

    def test_ignore_late_motion_and_preserve_strong_launch(self):
        a = self.samples()
        a[500:550, 1] = 0.07
        a[660:710, 1] = -0.3
        self.assertEqual(predict(a)[0], "right")
        a[500:550, 1] = 0.14
        a[550:600, 1] = -0.35
        self.assertEqual(predict(a)[0], "right")

    def test_still_short_and_invalid(self):
        a = self.samples()
        self.assertEqual(predict(a)[0], "none")
        self.assertEqual(predict(a[:350])[0], "short")
        with self.assertRaises(ValueError):
            predict(np.delete(a, np.s_[300:350], axis=0))
        a[500, 0] = a[499, 0]
        with self.assertRaises(ValueError):
            predict(a)


if __name__ == "__main__":
    unittest.main()
